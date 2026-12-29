/** What a model said was meant is never believed: every figure, market and direction is held against the words and the account. */
import { expect, it } from 'vitest';
import type { SayOrder, SayRead } from '@intafaced/contracts/trade-say-procedures';
import type { Market } from '../../plug';
import { createHeard } from './hear';
import { factsOf, heardOf, type Seen } from './meant';
import { ONE, parse } from './seen';

const market = (id: string, base: string, name: string, kind: 'perp' | 'spot', maxLeverage: number | null): Market =>
  ({
    id,
    base,
    quote: 'USDC',
    name,
    kind,
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage,
    sizeStep: '0.0001',
    priceStep: () => '0.1',
    minValue: '10',
  }) as Market;
const ALL = [
  market('BTC-PERP', 'BTC', 'Bitcoin', 'perp', 40),
  market('ETH-PERP', 'ETH', 'Ethereum', 'perp', 25),
  market('ETH-USDC', 'ETH', 'Ethereum', 'spot', null),
  market('LINK-USDC', 'LINK', 'Chainlink', 'spot', null),
  market('xyz:AAPL-PERP', 'AAPL', 'Apple', 'perp', 10),
];
const PRICE: Record<string, string> = {
  'BTC-PERP': '49300',
  'ETH-PERP': '1580',
  'ETH-USDC': '1580',
  'LINK-USDC': '7.8',
  'xyz:AAPL-PERP': '344',
};
const SEEN: Seen = {
  mine: {
    pos: [{ market: 'ETH-PERP', dir: 1, size: parse('1.2'), cost: parse('1900'), lev: 3n * ONE, iso: null, stop: null, target: null }],
    unread: false,
    old: false,
    coins: [{ where: 'trading', market: 'LINK-USDC', amount: parse('45') }],
    beside: 0n,
    orders: [],
    watch: [],
    setting: () => ({ lev: 5n * ONE, mode: 'cross' }),
    lastRisk: null,
    money: { equity: parse('12400'), free: () => parse('6180.55') },
  },
  look: {
    market: (id: string) => ALL.find((m) => m.id === id) ?? null,
    mark: (id: string) => (PRICE[id] ? parse(PRICE[id]) : null),
    best: () => ({ bid: null, ask: null }),
  },
  all: ALL,
  beside: {
    orders: [
      { id: 'a', market: 'BTC-PERP', side: 'buy', size: '0.02', price: '46500', role: 'entry' },
      { id: 'b', market: 'ETH-PERP', side: 'sell', size: '1', price: '1700', role: 'entry' },
    ],
    opened: new Map(),
    liquidation: new Map(),
    ended: [],
  },
};
const read = (...orders: SayOrder[]): SayRead => ({ kind: 'order', orders, say: '', replies: [] });
const hear = (text: string, ...orders: SayOrder[]) => heardOf(SEEN, factsOf(SEEN, text, null, new Map()), text, null, read(...orders));
const lines = (text: string, ...orders: SayOrder[]) => {
  const h = hear(text, ...orders);
  return h.is === 'orders' ? h.orders.map((o) => o.line || o.said!.draft) : h.is;
};
const buy = (more: Partial<SayOrder>): SayOrder => ({ do: 'open', markets: ['ETH'], what: 'trade', side: 'long', ...more });

// Catches: an amount that is a cent more than was said, or worked out by the model instead of here; the strict reader's own tests never see a share of money.
it('works every amount out itself, to the cent and never above what was said', () => {
  // A third of 6,180.55 is 2,060.18333…
  expect(lines('put 33.3333 percent of my free cash in ether', buy({ what: 'coin', size: '33.3333', size_is: '% of free' }))).toEqual([
    'buy ETH-USDC $2060.18',
  ]);
  expect(lines('long eth with 200 of my own at 5x', buy({ size: '200', size_is: 'margin', leverage: '5' }))).toEqual([
    'long ETH-PERP $1000 5x',
  ]);
  // The leverage that ether is set to, which is 5, and it stands in the order.
  expect(lines('long eth, 200 dollars margin, stop 1500', buy({ size: '200', size_is: 'margin', stop: '1500' }))).toEqual([
    'long ETH-PERP $1000 5x stop 1500',
  ]);
  // Nobody says whose money it is: then it is the whole trade, as in a typed line, and never five times that.
  expect(lines('long eth with 200 dollars, five x', buy({ size: '200', size_is: 'margin', leverage: '5' }))).toEqual([
    'long ETH-PERP $200 5x',
  ]);
  expect(lines('long eth with 10 percent of my free money, 5x', buy({ size: '10', size_is: '% of free', leverage: '5' }))).toEqual([
    'long ETH-PERP $618.05 5x',
  ]);
  expect(lines('buy 100 dollars of apple', buy({ markets: ['AAPL'], what: 'coin', size: '100', size_is: 'position' }))).toEqual([
    'long xyz:AAPL-PERP $100 1x',
  ]);
  // One percent of the 6,180.55 that are free, and not of the 12,400 in all.
  expect(lines('risk 1 percent of my free money on an eth long, stop 1500', buy({ size: '1', size_is: '% risk', stop: '1500' }))).toEqual([
    'long ETH-PERP risk 61.8 stop 1500',
  ]);
  // 45 LINK at 7.80 bring 351 dollars.
  expect(
    lines(
      'sell all my link and put it in ether',
      { do: 'close', markets: ['LINK'], what: 'coin' },
      buy({ what: 'coin', size: '100', size_is: 'proceeds', from: 1 }),
    ),
  ).toEqual(['sell LINK-USDC', 'buy ETH-USDC $351']);
});

// Catches: an order with a figure, a market or a direction that nobody said; the model's answer has the right shape in each of these, so no schema sees it.
it.each<[string, string, SayOrder]>([
  ['a size nobody said', 'long eth with a bit', buy({ size: '500', size_is: 'position' })],
  ['a stop nobody said', 'long 200 dollars of eth, stop at 1500', buy({ size: '200', size_is: 'position', stop: '1520' })],
  ['another market', 'long 200 dollars of chainlink', buy({ markets: ['BTC'], size: '200', size_is: 'position' })],
  ['the other direction', 'long 200 dollars of eth', buy({ side: 'short', size: '200', size_is: 'position' })],
  ['a direction nobody said', 'eth twenty bucks three x', buy({ size: '20', size_is: 'position', leverage: '3' })],
  [
    'a direction nobody said for something that is no coin here',
    '500 dollars on apple',
    buy({ markets: ['AAPL'], what: 'coin', size: '500', size_is: 'position' }),
  ],
  ['a trade against the one that is open', 'short 1 eth', buy({ side: 'short', size: '1', size_is: 'units' })],
  [
    'percent of the price that would take half the stake',
    'set a 20 percent stop on my eth long',
    { do: 'protect', markets: ['ETH'], stop: '20%' },
  ],
  [
    'the leverage of another trade as a stop',
    'long 200 dollars of bitcoin and out when it falls',
    buy({ markets: ['BTC'], size: '200', size_is: 'position', stop: '3%' }),
  ],
  ['a figure that was left out', 'long 200 dollars of eth at 5x, stop 1500', buy({ size: '200', size_is: 'position', stop: '1500' })],
  ['more than there is', 'put 9000 dollars in ether', buy({ what: 'coin', size: '9000', size_is: 'position' })],
  ['a stop on the wrong side', 'long 200 dollars of eth, stop 1700', buy({ size: '200', size_is: 'position', stop: '1700' })],
  ['a leverage nobody said', 'long 200 dollars of eth', buy({ size: '200', size_is: 'position', leverage: '3' })],
  ['a spoken leverage that was left out', 'eth long für zweihundert dollar fünffach', buy({ size: '200', size_is: 'position' })],
  ['the whole for a half', 'close half of my eth trade', { do: 'close', markets: ['ETH'], what: 'trade' }],
  ['dollars for pieces', 'sell 20 of my link', { do: 'close', markets: ['LINK'], what: 'coin', size: '20', size_is: 'position' }],
  ['percent for pieces', 'sell 20 of my link', { do: 'close', markets: ['LINK'], what: 'coin', size: '20', size_is: '% of it' }],
  [
    'the stop for the target',
    'long 200 dollars of eth stop 3% target 8%',
    buy({ size: '200', size_is: 'position', stop: '8%', target: '3%' }),
  ],
  ['the whole trade for their own money', 'long eth 5x with 200 margin', buy({ size: '200', size_is: 'position', leverage: '5' })],
  ['selling more than they have', 'sell 60 link', { do: 'close', markets: ['LINK'], what: 'coin', size: '60', size_is: 'units' }],
])('asks instead of taking %s', (_, text, order) => {
  expect(hear(text, order).is).toBe('ask');
});

// Catches: "cancel the second one" taking away another order, because the first was filled while the sentence was being read.
it('counts waiting orders as they stood when it was asked', () => {
  const text = 'cancel the second one',
    facts = factsOf(SEEN, text, null, new Map()),
    later: Seen = { ...SEEN, beside: { ...SEEN.beside, orders: SEEN.beside.orders.slice(1) } },
    order: SayOrder = { do: 'cancel', order: 2 },
    one = heardOf(later, facts, text, null, read(order), ['a', 'b']);
  expect(one).toMatchObject({ is: 'orders', orders: [{ said: { draft: { do: 'cancel', market: 'ETH-PERP' } } }] });
  expect(heardOf(later, facts, text, null, read({ ...order, order: 1 }), ['a', 'b']).is).toBe('ask');
});

const heardBy = (who: { id: string | null }, answer: () => Promise<unknown>, open = true) =>
  createHeard({
    userId: () => who.id,
    seen: () => SEEN,
    volume: () => new Map(),
    open: async () => ({ ok: true, data: { open } }),
    read: answer as never,
  });
const settle = async (): Promise<void> => {
  for (let i = 0; i < 9; i++) await Promise.resolve();
};

// Catches: an order worked out from one person's account shown to the next one who signs in on the same page.
it('gives nobody what was read for somebody else', async () => {
  const who = { id: 'first' as string | null };
  let answers: (is: unknown) => void = () => undefined;
  const heard = heardBy(who, () => new Promise((is) => (answers = is)));
  heard.on();
  await settle();
  heard.ask('put 20 dollars in ether', null);
  expect(heard.of('put 20 dollars in ether', null)).toEqual({ is: 'reading' });
  who.id = 'second';
  answers({ ok: true, data: read(buy({ what: 'coin', size: '20', size_is: 'position' })) });
  await settle();
  expect(heard.of('put 20 dollars in ether', null)).toBeNull();
});

// Catches: a server without a key, or one that fails, leaving somebody with a sentence that waits for ever instead of the app as it is without all this.
it('steps aside where nobody reads', async () => {
  const none = heardBy({ id: 'one' }, () => Promise.reject(new Error('never asked')), false);
  none.on();
  await settle();
  expect(none.on()).toBe(false);
  none.ask('put 20 dollars in ether', null);
  expect(none.of('put 20 dollars in ether', null)).toBeNull();

  const fails = heardBy({ id: 'one' }, async () => ({ ok: false, reason: 'unavailable', message: '', code: 'trade.say_unavailable' }));
  fails.on();
  await settle();
  fails.ask('put 20 dollars in ether', null);
  await settle();
  expect(fails.of('put 20 dollars in ether', null)).toEqual({ is: 'off' });
});
