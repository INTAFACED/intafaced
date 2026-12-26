import { expect, it, vi } from 'vitest';
import { cmp, sub } from '../../base/dec';
import { byLoss, moveOf, percentAsked } from '../../base/trade-risk';
import type { Draft, Known, Plug, Quote } from '../../plug';
import type { CopyPart, Found, FoundOrder, FoundTrade } from '../../plug/copy';
import { cell } from '../cell';
import { publicMarks } from '../market';
import { lookOnly } from './look-only';
import { readBook } from './read-book';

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
    kept: (name: string, first: unknown) => ({ ...mine, set: (value: unknown) => void saved.set(name, value ?? first) }),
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
  const [home, desk] = [readBook(plug, found), lookOnly(plug, found, () => false)];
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
  expect(value(holdings.read()).map((h) => [h.asset, h.value])).toEqual([
    ['HYPE', '210'],
    ['USDC', '9985.82'],
  ]);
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
  const desk = lookOnly(plug, found, () => false);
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
  const desk = lookOnly(plug, found, () => false);
  go(THEN);
  for (const part of Object.values(desk)) if (part && typeof part === 'object' && 'read' in part) (part as Plug['account']).read();
  const PUBLIC = ['who', 'markets', 'quotes', 'quote', 'book', 'prints', 'candles', 'lately', 'glass', 'watchlist', 'copy', 'kept'];
  expect([...taken].filter((name) => !PUBLIC.includes(name))).toEqual([]);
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
});

// Catches: a trade or a percent of one account asked about the next one, and an address told of an account that was only lent.
it('keeps the question for both rooms, and for this reading alone', () => {
  const { plug } = person();
  const [home, desk] = [readBook(plug, found), lookOnly(plug, found, () => false)];
  home.borrowed!.asked.set({ market: 'ETH-PERP', move: 7.5, all: false });
  expect(value(desk.borrowed!.asked.read())).toMatchObject({ market: 'ETH-PERP', move: 7.5 });
  expect(desk.borrowed!.address).toBeNull();
  // its past comes in a moment later, and it is still the same one
  const later = { ...found, history: { points: [], words: '' } };
  expect(lookOnly(plug, later, () => false)).toBe(desk);
  const next = lookOnly(plug, { ...found, at: AT + 60_000 }, () => false);
  expect(next).not.toBe(desk);
  expect(value(next.borrowed!.asked.read())).toEqual({ market: null, move: null, all: false });
});

// Catches: the second at which an order was placed on the account that we lend. The exchange's public record names whoever placed one then.
it('tells the time of an order only for an address that somebody pasted themselves', async () => {
  const orders = (of: Found) => value(lookOnly(person().plug, of, () => false).orders.read());
  expect(orders(found)).toMatchObject([{ id: '7', at: AT, undated: true }]);
  const pasted = { ...found, address: `0x${'c0'.repeat(20)}` };
  expect(orders(pasted)).toMatchObject([{ id: '7', at: AT - 1_000 }]);
  expect(orders(pasted)[0]!.undated).toBeUndefined();
  const refused = async (of: Found) => lookOnly(person().plug, of, () => false).review({ do: 'close all' });
  expect(await refused(found)).toMatchObject({ words: 'This is a borrowed account. You can look at it, not trade it.' });
  expect(await refused(pasted)).toMatchObject({ words: 'This is a public account. You can look at it, not trade it.' });
});

// Catches: leaving that clears the copy a person has made, or a reading from the desk that becomes a copy by itself.
it('leaves without touching a person’s own account, and ends what a visitor read', async () => {
  const signedIn = person();
  const theirs = lookOnly(signedIn.plug, found, () => false);
  await theirs.look!(null);
  await expect(theirs.look!(`0x${'c0'.repeat(20)}`)).resolves.toMatchObject({ refused: 'watching.at_home' });
  expect(signedIn.copy.clear).not.toHaveBeenCalled();
  expect(signedIn.copy.read).not.toHaveBeenCalled();
  const visitor = person('visitor');
  await lookOnly(visitor.plug, found, () => true).look!(null);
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
