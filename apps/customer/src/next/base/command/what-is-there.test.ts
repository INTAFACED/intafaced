/** "Move my buy order to 60,000" and "double my position": sentences about what stands there already, which must never become a second order. TEST figures. */
import { expect, it } from 'vitest';
import type { Known, Live, Market, Order, Plug, Position, Preview } from '../../plug.ts';
import { waitingOrder } from '../../../features/trade/risk/__fixtures__/hurt-fixture';
import { orderOf } from '../../live/account.ts';
import { marketsOf, type Seen } from './rows.ts';
import { tradersWords } from './traders-words.ts';
import { addLine, addsTo, changesOrder, orderLine } from './what-is-there.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const market = (base: string, name: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name,
    quote: 'USDC',
    kind: 'perp',
    group: 'crypto',
    open: true,
    sizeStep: '0.001',
    priceStep: () => '1',
  });
const order = (id: string, base: string, side: 'buy' | 'sell', more: Partial<Order> = {}): Order =>
  partial<Order>({
    id,
    market: `${base}-PERP`,
    side,
    kind: 'limit',
    price: '50000',
    size: '1',
    filled: '0',
    // As the account calls every order that isn't a stop or a target.
    role: 'entry',
    ...more,
  });
const held = (base: string, side: 'long' | 'short', size: string): Position => partial<Position>({ market: `${base}-PERP`, side, size });
const seenOf = (orders: readonly Order[], positions: readonly Position[] = []): Seen =>
  partial<Seen>({
    here: null,
    plug: partial<Plug>({
      markets: live([market('BTC', 'Bitcoin'), market('ETH', 'Ethereum')]),
      orders: live(orders),
      positions: live(positions),
      preview: () => partial<Preview>({ problems: [] }),
    }),
  });
const asked = (s: Seen, text: string) => orderLine(s, marketsOf(s.plug), text);

// Catches: a second buy, where the first one was to be moved.
it.each([
  ['move my buy order to 60000', 'a'],
  ['change my btc order to $60,000', 'a'],
  ['raise my bid to 60k', 'a'],
  ['lower my sell order to 60000.', 'c'],
  ['move my order on eth to 60000', 'c'],
])('“%s” moves the one that waits', (text, orderId) => {
  const s = seenOf([order('a', 'BTC', 'buy'), order('b', 'BTC', 'sell', { role: 'target' }), order('c', 'ETH', 'sell')]);
  expect(asked(s, text)).toMatchObject({
    off: null,
    acts: [{ do: { to: 'review', draft: { do: 'change order', orderId, price: '60000' } } }],
  });
});
// Catches: "You have no buy order that waits" beside a real one, because the account gives it a mark the orders of this test hadn't (seen on a tester, 31 Dec 2026).
it('knows a waiting order as the account itself writes it down', () => {
  const at = (more: Parameters<typeof waitingOrder>[0]) => orderOf(waitingOrder(more), 0),
    buy = at({ symbol: 'BTC-PERP', side: 'buy', price: '48000', amount: '0.01041', remaining: '0.01041' }),
    s: Seen = { ...seenOf([buy], [held('ETH', 'long', '0.6')]), here: 'ETH-PERP' };
  for (const text of ['move my buy order to 47500', 'move my btc buy order to 47500', 'move my order to 47500'])
    expect(asked(s, text), text).toMatchObject({
      off: null,
      acts: [{ do: { to: 'review', draft: { do: 'change order', orderId: buy.id, price: '47500' } } }],
    });
});
// Catches: "you have none" while nobody knows yet.
it.each([
  [{ is: 'loading' }, 'Your orders are still being read.'],
  [{ is: 'unknown', why: '' }, 'Your orders can’t be read right now.'],
  [{ is: 'old', value: [], at: 0 }, 'Your orders are being checked. Try again in a moment.'],
] as [Known<readonly Order[]>, string][])('never says that none waits while they aren’t read: %o', (now, off) => {
  const s = seenOf([]);
  const plug = { ...s.plug, orders: { read: () => now, watch: () => () => {} } };
  expect(asked({ ...s, plug }, 'move my buy order to 60000')).toMatchObject({ off, acts: [] });
});
it('asks which one, or says that there is none', () => {
  const two = seenOf([order('a', 'BTC', 'buy'), order('c', 'ETH', 'buy')]);
  expect(asked(two, 'move my buy order to 60000')).toMatchObject({
    off: 'Which order?',
    acts: [],
    next: ['move my btc buy order to 60000', 'move my eth buy order to 60000'],
  });
  expect(asked(seenOf([order('a', 'BTC', 'buy'), order('d', 'BTC', 'buy')]), 'move my buy order to 60000')).toMatchObject({
    off: 'You have 2 of them. Open the one you mean.',
    acts: [],
  });
  expect(asked(two, 'move my sell order to 60000')).toMatchObject({ off: 'You have no sell order that waits.', acts: [] });
  expect(asked(two, 'move my zzz order to 60000')).toMatchObject({ off: 'I don’t know “zzz”.', acts: [] });
});
it.each([
  'set a buy order at 60000',
  'move my stop to 60000',
  'move my stop order to 60000',
  'move my tp order to 60000',
  'move my sl order to 60000',
  'change my loss limit to 200',
  'move my target to 60000',
  'move my bids up 1%',
  'buy btc at 60000',
  'put 500 in btc at 60000',
])('“%s” changes no order', (text) => expect(changesOrder(text)).toBe(false));

const LONG = seenOf([], [held('ETH', 'long', '1.5')]),
  TWO = seenOf([], [held('ETH', 'long', '1.5'), held('BTC', 'short', '0.02')]);
it.each<[string, Seen, string | null]>([
  ['double my position', LONG, 'long eth 1.5 eth'],
  ['double my btc short', TWO, 'short btc 0.02 btc'],
  ['double my btc', TWO, 'short btc 0.02 btc'],
  ['double eth', TWO, 'long eth 1.5 eth'],
  ['add to my eth long', TWO, 'long eth'],
  ['add $500 to my btc short', TWO, 'short btc $500'],
  // Which one isn't said, so nothing is taken.
  ['double my position', TWO, null],
  ['add to my position', TWO, null],
  ['double my position', seenOf([]), null],
  ['add eth to my watchlist', LONG, null],
  ['add $500 to my account', LONG, null],
  ['add 0.5 eth to my eth long', LONG, 'long eth 0.5 eth'],
  ['add 2k to my eth long', LONG, 'long eth 2k'],
  // About the money behind it, its stop, or another coin.
  ['add 20 margin to my eth long', LONG, null],
  ['add $20 margin to my position', LONG, null],
  ['add 3000 stop to my eth long', LONG, null],
  ['add 1 btc to my eth long', LONG, null],
  // The side that was said is the one that is meant, whatever is on screen.
  ['double my short', { ...TWO, here: 'ETH-PERP' }, 'short btc 0.02 btc'],
  ['double my long', { ...TWO, here: 'BTC-PERP' }, 'long eth 1.5 eth'],
  ['add $500 to my short', TWO, 'short btc $500'],
  ['add $500 to my btc long', TWO, null],
  ['double my eth short', LONG, null],
  ['double my short', LONG, null],
])('“%s”', (text, s, line) => expect(addsTo(s, marketsOf(s.plug), text)).toBe(line));

it.each([
  ['i lost too much, lock me out', 'done for today'],
  ['i lost too much, don’t let me trade', 'done for today'],
  ['I’ve lost enough so stop me from trading today', 'done for today'],
  ['change my leverage on eth to 5x', 'leverage 5x eth'],
  ['set leverage to 5x on eth', 'leverage 5x eth'],
  ['go cross', 'cross margin'],
  ['buy when eth drops to 1500 for $200 stop 5%', 'if eth drops to 1500 buy eth $200 stop 5%'],
  ['all in on eth', 'long eth 100%'],
  ['buy btc with half my balance stop 2%', 'buy btc 50% of my balance stop 2%'],
  ['eth funding rate', 'eth funding'],
  ['what is sol trading at?', 'sol price'],
  ['my trades today', 'how did my trades go today'],
  ['which trade has no stop', 'where are my stops'],
  ['bills', 'what bills are due'],
  ['can i still pay my rent if all my stops hit', 'can i pay my rent'],
  ['how much funding do i pay on eth', 'eth funding'],
  ['put $500 in savings', 'savings'],
  ['eth on the 1h', 'eth 1h'],
  ['show me btc on the daily', 'btc 1d'],
])('“%s” is “%s”', (typed, means) => expect(tradersWords(typed)).toBe(means));
it.each([
  'i lost my phone',
  'how much have i lost today',
  'i lost $200 yesterday',
  'i lost $50, don’t stop me from trading',
  'is my eth up today',
  'alert eth on the 1h',
  'pnl on the daily',
  'move 500 to anna',
  'done for today',
  'move btc to isolated storage',
  'spread',
])('“%s” stays as it was typed', (typed) => expect(tradersWords(typed)).toBe(typed === 'spread' ? 'order book' : typed));
// Catches: "double my position" with two open, or with none, that ends in a list of settings.
it('asks which trade, or says that there is none', () => {
  const line = (s: Seen, text: string) => addLine(s, marketsOf(s.plug), text);
  expect(line(TWO, 'double my position')).toMatchObject({ off: 'Which trade?', next: ['double my eth', 'double my btc'] });
  expect(line(TWO, 'add $500 to my trade')).toMatchObject({ next: ['add $500 to my eth long', 'add $500 to my btc short'] });
  expect(line(LONG, 'add to my btc long')).toMatchObject({ off: 'You have no BTC long open.', next: ['long btc '] });
  expect(line(TWO, 'add $500 to my btc long')).toMatchObject({ off: 'You have no BTC long open.', acts: [] });
  expect(line(LONG, 'double my short')).toMatchObject({ off: 'You have no short open.', acts: [] });
  expect(line(LONG, 'double my btc')).toMatchObject({ off: 'You have no BTC trade open.' });
  expect(line(seenOf([]), 'double my position')).toMatchObject({ off: 'You have no trade open.' });
  expect(line(LONG, 'double my position')).toBeNull();
});
