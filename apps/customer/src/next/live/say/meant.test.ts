/** What a model said was meant is never believed: every figure, market and direction is held against the words and the account. */
import { expect, it, vi } from 'vitest';
import type { SayOrder, SayRead } from '@intafaced/contracts/trade-say-procedures';
import type { Market } from '../../plug';
import { createHeard } from './hear';
import { wordsOf } from './words-of';
import { factsOf, heardOf, type Seen } from './meant';
import { ONE, parse } from './seen';
import { NO_STOP, SAME_STOP, answered } from '../../plug/heard';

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
      { id: 'a', market: 'BTC-PERP', side: 'buy', size: '0.02', price: '46500', role: 'entry', stop: null, target: null, at: null },
      { id: 'b', market: 'ETH-PERP', side: 'sell', size: '1', price: '1700', role: 'entry', stop: null, target: null, at: null },
    ],
    opened: new Map(),
    liquidation: new Map(),
    bought: new Map(),
    ended: [],
  },
};
const read = (...orders: SayOrder[]): SayRead => ({ kind: 'order', orders, say: '', replies: [], aside: [] });
const twice = (...orders: SayOrder[]) => ({ reads: [read(...orders), read(...orders)], meanings: [] });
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
  const btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], ...more });
  expect(lines('long btc with 200 of my own at 5x', btc({ size: '200', size_is: 'margin', leverage: '5' }))).toEqual([
    'long BTC-PERP $1000 5x',
  ]);
  // The leverage that bitcoin is set to, which is 5, and it stands in the order.
  expect(lines('long btc, 200 dollars margin, stop 48000', btc({ size: '200', size_is: 'margin', stop: '48000' }))).toEqual([
    'long BTC-PERP $1000 5x stop 48000',
  ]);
  // More of the ether trade goes in at what that one runs at, which is 3.
  expect(lines('200 of my own more into the eth long', buy({ size: '200', size_is: 'margin' }))).toEqual(['long ETH-PERP $600']);
  // A misheard word calls it their own too, when the model shows which.
  expect(lines('long btc 200 merging 5x', btc({ size: '200', size_is: 'margin', own: '200 merging', leverage: '5' }))).toEqual([
    'long BTC-PERP $1000 5x',
  ]);
  // Nobody says whose money it is: then it is never five times that.
  expect(lines('long btc with 200 dollars, five x', btc({ size: '200', size_is: 'position', leverage: '5' }))).toEqual([
    'long BTC-PERP $200 5x',
  ]);
  expect(lines('long btc with 200 dollars, five x', btc({ size: '200', size_is: 'margin', own: 'with 200 dollars', leverage: '5' }))).toBe(
    'ask',
  );
  expect(lines('long btc with 10 percent of my free money, 5x', btc({ size: '10', size_is: '% of free', leverage: '5' }))).toEqual([
    'long BTC-PERP $618.05 5x',
  ]);
  // What Apple is set to stands on the last screen, and nobody named another one.
  expect(lines('buy 100 dollars of apple', buy({ markets: ['AAPL'], what: 'coin', size: '100', size_is: 'position' }))).toEqual([
    'long xyz:AAPL-PERP $100',
  ]);
  // A market holds one trade: against it, an order makes it smaller.
  expect(lines('short 1 eth', buy({ side: 'short', size: '1', size_is: 'units' }))).toEqual(['close exactly 1 ETH-PERP']);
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
  ['more than there is of the trade it goes against', 'short 2 eth', buy({ side: 'short', size: '2', size_is: 'units' })],
  ['another leverage than the open trade has', 'long 200 dollars of eth at 5x', buy({ size: '200', size_is: 'position', leverage: '5' })],
  [
    'a market that only stands on the screen',
    'long 200 dollars at 2x',
    buy({ markets: ['BTC'], size: '200', size_is: 'position', leverage: '2' }),
  ],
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

// Catches: "if it falls to 48000 buy" only watched, or refused in one reading and taken in another, where an order at 48000 waits on the exchange.
it('lets an order wait at the price that is better than the one of now', () => {
  const at = (price: string, side: 'long' | 'short') =>
    lines(
      `if bitcoin gets to ${price} ${side} 200 dollars`,
      buy({ markets: ['BTC'], side, size: '200', size_is: 'position', stop: 'none', when_price: price }),
    );
  expect(at('48000', 'long')).toEqual(['long BTC-PERP $200 no stop at 48000']);
  expect(at('50000', 'long')).toEqual(['if BTC-PERP rises to 50000 long BTC-PERP $200 no stop']);
  expect(at('50000', 'short')).toEqual(['short BTC-PERP $200 no stop at 50000']);
});

// Catches: "achtundzwanzig tausend fünfhundert" heard as three figures, so that a stop that was named is asked for.
it('hears a German thousand that was written in several words', () => {
  const at = (text: string) => lines(text, buy({ size: '200', size_is: 'position', stop: '1500' }));
  expect(at('ether long für 200 dollar, stopp bei ein tausend fünf hundert')).toEqual(['long ETH-PERP $200 stop 1500']);
  expect(at('ether long für 200 dollar, stopp bei tausend fünfhundert')).toEqual(['long ETH-PERP $200 stop 1500']);
});

// Catches: a waiting sale cancelled because somebody sells all of a coin, although they never spoke of it.
it('cancels nothing that nobody asked to have cancelled', () => {
  const held: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, coins: [{ where: 'trading', market: 'LINK-USDC', amount: parse('45'), free: parse('25') } as const] },
    },
    of = (text: string) =>
      heardOf(
        held,
        factsOf(held, text, null, new Map()),
        text,
        null,
        read({ do: 'cancel', order: 1 }, { do: 'close', markets: ['LINK'], what: 'coin' }),
      );
  expect(of('sell my link please, all of them')).toMatchObject({ is: 'ask', say: expect.stringContaining('20') });
  const both = 'cancel the bitcoin order and sell 25 link',
    asked = read({ do: 'cancel', order: 1 }, { do: 'close', markets: ['LINK'], what: 'coin', size: '25', size_is: 'units' });
  expect(heardOf(held, factsOf(held, both, null, new Map()), both, null, asked)).toMatchObject({
    orders: [{ said: { draft: { do: 'cancel', orders: ['a'] } } }, { line: 'sell exactly 25 LINK-USDC' }],
  });
});

// Catches: half of an open trade closed where the words fit the coins as well, and say nothing of either.
it('asks of what, where a part is to go and nothing says of what', () => {
  const half: SayOrder = { do: 'close', markets: ['ETH'], what: 'trade', size: '50', size_is: '% of it' };
  for (const text of ['take half off and leave the rest running', 'nimm die Hälfte raus und lass den Rest laufen'])
    expect(hear(text, half)).toMatchObject({ is: 'ask', replies: ['ETH', 'LINK'] });
  for (const text of ['take half off my trade', 'half of my long can go', 'take half off my ether'])
    expect(lines(text, half)).toEqual(['close 50% ETH-PERP']);
});

// Catches: all coins in the red sold where one of them was meant, the one that lost most.
it('asks which one, where the words mean the furthest of several and the order takes them all', () => {
  const held: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, coins: [...SEEN.mine.coins, { where: 'trading', market: 'ETH-USDC', amount: parse('2') } as const] },
    },
    of = (text: string) =>
      heardOf(held, factsOf(held, text, null, new Map()), text, null, read({ do: 'close', markets: ['ETH', 'LINK'], what: 'coin' }));
  expect(of('die Münzen wo ich am meisten im Minus bin, weg damit')).toMatchObject({
    is: 'ask',
    replies: ['only ETH', 'only LINK', 'all of these'],
  });
  expect(of('beide Münzen wo ich am meisten im Minus bin, weg damit')).toMatchObject({ is: 'orders' });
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
  answers({ ok: true, data: twice(buy({ what: 'coin', size: '20', size_is: 'position' })) });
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

// Catches: an answer that came while our server was still allowed to wait for it, thrown away because the prices had taken their time before.
it('waits for an answer as long as our server does, and no longer than a little more', async () => {
  vi.useFakeTimers();
  const text = 'put 20 dollars in ether',
    data = twice(buy({ what: 'coin', size: '20', size_is: 'position' }));
  for (const [ms, is] of [
    [13_000, 'orders'],
    [15_000, 'off'],
  ] as const) {
    let answers: (is: unknown) => void = () => undefined;
    const heard = heardBy({ id: 'one' }, () => new Promise((is) => (answers = is)));
    heard.on();
    await vi.advanceTimersByTimeAsync(1);
    heard.ask(text, null);
    await vi.advanceTimersByTimeAsync(ms);
    answers({ ok: true, data });
    await vi.advanceTimersByTimeAsync(1);
    expect(heard.of(text, null)?.is).toBe(is);
  }
  vi.useRealTimers();
});

// Catches: an order without a stop that nobody was asked about, and the answer to that question read by the model a second time, as something else.
it('says which order lacks a stop, and keeps the sentence with that answer', async () => {
  const text = 'long 200 dollars of eth',
    order = buy({ size: '200', size_is: 'position' });
  expect(hear(text, order)).toEqual({ is: 'orders', orders: [{ line: 'long ETH-PERP $200', lacks: 'stop' }] });
  expect(hear(`${text}, stop 1500`, { ...order, stop: '1500' })).toEqual({
    is: 'orders',
    orders: [{ line: 'long ETH-PERP $200 stop 1500' }],
  });
  let asked = 0;
  const heard = heardBy({ id: 'one' }, async () => ((asked += 1), { ok: true, data: twice(order) }));
  heard.on();
  await settle();
  heard.ask(text, null);
  await settle();
  expect(heard.of(answered(text, NO_STOP), null)).toEqual({ is: 'orders', orders: [{ line: 'long ETH-PERP $200 no stop' }] });
  expect(asked).toBe(1);
});

// Catches: an order standing ready that only one of two readings of the same words saw in them: 2,000 where the other one read 3,000, or asked.
it('has an order ready only where both readings say the same', async () => {
  const text = 'long eth for 200 or 300 dollars',
    [two, three] = ['200', '300'].map((size) => read(buy({ size, size_is: 'position', stop: 'none' }))) as [SayRead, SayRead],
    asks: SayRead = { kind: 'ask', orders: [], say: '200 or 300 dollars?', replies: ['200', '300'], aside: [] },
    story: SayRead = { kind: 'nothing', orders: [], say: '', replies: [], aside: [] },
    of = async (first: SayRead, second: SayRead, words = text, meanings: { is: string; of100: number }[] = []) => {
      const heard = heardBy({ id: 'one' }, async () => ({ ok: true, data: { reads: [first, second], meanings } }));
      heard.on();
      await settle();
      heard.ask(words, null);
      await settle();
      return heard;
    },
    aside = (one: SayRead, ...said: string[]): SayRead => ({ ...one, aside: said }),
    differ = await of(aside(two, '300'), aside(three, '200')),
    line = 'long ETH-PERP $200 no stop';
  expect((await of(aside(two, '300'), aside(two, 'or 300'))).of(text, null)).toEqual({ is: 'orders', orders: [{ line }] });
  expect(differ.of(text, null)).toMatchObject({ is: 'ask', replies: [line, 'long ETH-PERP $300 no stop'], either: true });
  expect(differ.of(answered(text, line), null)).toEqual({ is: 'orders', orders: [{ line }] });
  // Both readers may pass over what one in ten would mean, and one in a hundred is nobody.
  const can = (of100: number) => [
    { is: 'long eth, 200 dollars', of100: 100 - of100 },
    { is: 'long 200 eth', of100 },
  ];
  expect((await of(aside(two, '300'), aside(two, '300'), text, can(10))).of(text, null)).toMatchObject({
    is: 'ask',
    replies: ['long eth, 200 dollars', 'long 200 eth'],
  });
  expect((await of(aside(two, '300'), aside(two, '300'), text, can(1))).of(text, null)).toMatchObject({ is: 'orders' });
  // A third is a part to one and a number of pieces to the other: the same order.
  const third = await of(
    read({ do: 'close', markets: ['LINK'], what: 'coin', size: '100/3', size_is: '% of it' }),
    read({ do: 'close', markets: ['LINK'], what: 'coin', size: '45/3', size_is: 'units' }),
    'sell a third of my link',
  );
  expect(third.of('sell a third of my link', null)).toMatchObject({ is: 'orders' });
  for (const other of [asks, story]) {
    expect((await of(aside(two, '300'), other)).of(text, null)).toMatchObject({ is: 'ask' });
    expect((await of(other, aside(two, '300'))).of(text, null)).toMatchObject({ is: 'ask' });
  }
});

// Catches: "sell 30" of 45 LINK of which 20 wait in a sale turned into two thirds of the 25 that are left, 16.67 instead of 30.
it('counts a part of a coin of what no waiting sale holds', () => {
  const coin = { where: 'trading', market: 'LINK-USDC', amount: parse('45'), free: parse('25') } as const,
    held: Seen = { ...SEEN, mine: { ...SEEN.mine, coins: [coin] } },
    sell = (size: string) =>
      heardOf(
        held,
        factsOf(held, `sell ${size} link`, null, new Map()),
        `sell ${size} link`,
        null,
        read({ do: 'close', markets: ['LINK'], what: 'coin', size, size_is: 'units' }),
      );
  expect(sell('20')).toMatchObject({ is: 'orders', orders: [{ line: 'sell exactly 20 LINK-USDC' }] });
  expect(sell('30')).toMatchObject({ is: 'ask', say: expect.stringContaining('25') });
});

// Catches: "out if I'm down 60" that loses 63 with the fees and the worst price it may get in at.
it('puts a stop that was said as a loss where no more than that is lost, fees and all', () => {
  const seen: Seen = {
      ...SEEN,
      look: {
        ...SEEN.look,
        // 200 dollars at 1580: what the price takes, and 30 cents on top for fees and a worse price.
        preview: (d) => ({ ifStop: 'stop' in d && d.stop ? String((Number(d.stop) - 1580) * (200 / 1580) - 0.3) : null }) as never,
      },
    },
    text = 'long 200 dollars of eth, out if i am down 10',
    h = heardOf(seen, factsOf(seen, text, null, new Map()), text, null, read(buy({ size: '200', size_is: 'position', stop: 'loss 10' }))),
    stop = Number(/stop (\S+)$/.exec(h.is === 'orders' ? h.orders[0]!.line : '')?.[1]);
  // (10 − 0.30) × 7.9 = 76.63 below 1580, on the next step above
  expect(stop).toBe(1503.4);
});

// Catches: "if it breaks 1700 go long, out if I'm down 10" that loses 12: what it comes to was counted without the fees, or from the price of now.
it('counts a loss from the price an order waits for', () => {
  const seen: Seen = {
      ...SEEN,
      look: {
        ...SEEN.look,
        preview: () => ({ ifStop: null }) as never,
        previewAt: (d, _, price) =>
          ({ ifStop: 'stop' in d && d.stop ? String((Number(d.stop) - Number(price)) * (200 / Number(price)) - 0.3) : null }) as never,
      },
    },
    text = 'if btc breaks 50000 long 200 dollars, out if i am down 10',
    h = heardOf(
      seen,
      factsOf(seen, text, null, new Map()),
      text,
      null,
      read(buy({ markets: ['BTC'], size: '200', size_is: 'position', stop: 'loss 10', when_market: 'BTC', when_price: '50000' })),
    ),
    stop = Number(/stop (\S+)$/.exec(h.is === 'orders' ? h.orders[0]!.line : '')?.[1]);
  // (10 − 0.30) × 250 = 2425 below 50000, on the next step above
  expect(stop).toBe(47575.1);
});

// Catches: "sorry, I meant meta, not apple" asked what about apple, which they hold.
it('asks about no market that was taken back', () => {
  const text = 'long ether 5x with 250 dollars, no wait, bitcoin, not ethereum';
  expect(
    heardOf(SEEN, factsOf(SEEN, text, null, new Map()), text, null, {
      ...read(buy({ markets: ['BTC'], size: '250', size_is: 'position', leverage: '5' })),
      aside: ['ether', 'ethereum'],
    }),
  ).toMatchObject({ is: 'orders' });
});

// Catches: a figure begun in words asked about as one nobody took up: "4 and a half cents".
it('takes a figure that begins in digits and goes on in words', () => {
  expect(hear('long 200 dollars of eth, stop at 15 hundred', buy({ size: '200', size_is: 'position', stop: '1500' })).is).toBe('orders');
  expect(hear('long 200 dollars of eth, stop bei 15 fünfzig', buy({ size: '200', size_is: 'position', stop: '1550' })).is).toBe('orders');
  expect(
    hear(
      'buy 30 link if it gets down to 7 and a half',
      buy({ markets: ['LINK'], what: 'coin', size: '30', size_is: 'units', limit: '7.5' }),
    ).is,
  ).toBe('orders');
  expect(hear('long 200 dollars of eth, stop at 15 20', buy({ size: '200', size_is: 'position', stop: '1520' })).is).toBe('orders');
  expect(hear('long eth with half a grand, stop at 1500', buy({ size: '500', size_is: 'position', stop: '1500' })).is).toBe('orders');
});

// Catches: a trade turned round with a stop on its new side that nobody named, or with its protection gone and nobody told.
it('asks for the stop of a trade that is turned round, and knows both answers already', () => {
  const [open] = SEEN.mine.pos,
    seen: Seen = { ...SEEN, mine: { ...SEEN.mine, pos: [{ ...open!, stop: { price: parse('1500') } as never }] } },
    turn = (at: Seen, ...orders: SayOrder[]) =>
      heardOf(at, factsOf(at, 'turn my eth trade round', null, new Map()), 'turn my eth trade round', null, read(...orders)),
    flip: SayOrder = { do: 'flip', markets: ['ETH'] },
    comes = (more: object) => ({ is: 'orders', orders: [{ said: { draft: { do: 'flip', market: 'ETH-PERP', ...more } } }] });
  expect(turn(SEEN, flip)).toMatchObject(comes({}));
  expect(turn(seen, flip)).toMatchObject({
    is: 'ask',
    replies: [NO_STOP, SAME_STOP],
    settled: { [NO_STOP]: comes({ bare: true }), [SAME_STOP]: comes({}) },
  });
});

// Catches: 351 dollars put into the next coin where the sale brings 350.75 after its fee; the difference comes out of money nobody spoke of.
it('puts no more into the next order than the sale brings after its fee', () => {
  const seen: Seen = { ...SEEN, look: { ...SEEN.look, preview: (d) => ({ fee: d.do === 'close' ? '0.25' : null }) as never } },
    text = 'sell all my link and put it in ether',
    h = heardOf(
      seen,
      factsOf(seen, text, null, new Map()),
      text,
      null,
      read({ do: 'close', markets: ['LINK'], what: 'coin' }, buy({ what: 'coin', size: '100', size_is: 'proceeds', from: 1 })),
    );
  expect(h).toMatchObject({ orders: [{ line: 'sell LINK-USDC' }, { line: 'buy ETH-USDC $350.75' }] });
});

// Catches: "to where I got in" set at break-even with the fees in it, a price nobody said.
it('keeps the price somebody got in at apart from break-even', () => {
  const seen: Seen = { ...SEEN, mine: { ...SEEN.mine, pos: [{ ...SEEN.mine.pos[0]!, cost: parse('1874.4') }] } },
    stopAt = (stop: string) => {
      const text = 'pull the stop of my eth up to where i got in',
        h = heardOf(seen, factsOf(seen, text, null, new Map()), text, null, read({ do: 'protect', markets: ['ETH'], stop }));
      return h.is === 'orders' ? h.orders[0]!.line : h;
    };
  // 1874.40 dollars for 1.2 coins
  expect(stopAt('entry')).toMatch(/ stop 1562$/);
  expect(stopAt('even')).toMatch(/ stop (?:to )?entry$/);
});

// Catches: "cancel the long at 46500" asked back what the 46500 is for.
it('knows a waiting order by the price somebody calls it by', () => {
  const cancel: SayOrder = { do: 'cancel', markets: ['BTC'], order: 1 };
  expect(hear('cancel the btc long at 46500', cancel)).toMatchObject({
    is: 'orders',
    orders: [{ said: { draft: { do: 'cancel', orders: ['a'] } } }],
  });
  expect(hear('cancel the btc long at 44000', cancel).is).toBe('ask');
});

// Catches: "close my oil" with US oil and Brent both open, and one of them closed as if it had been named.
it('asks which one where a word fits two open trades, and only there', () => {
  const [open] = SEEN.mine.pos,
    all = [...ALL, ...(['CL', 'BRENTOIL'] as const).map((base) => ({ ...ALL[0]!, id: `${base}-PERP`, base, name: base }))],
    seen: Seen = {
      ...SEEN,
      all,
      mine: {
        ...SEEN.mine,
        pos: [
          { ...open!, market: 'CL-PERP', dir: -1 },
          { ...open!, market: 'BRENTOIL-PERP' },
        ],
      },
      look: { ...SEEN.look, market: (id) => all.find((m) => m.id === id) ?? null, mark: () => parse('80') },
    },
    closes = (text: string) =>
      heardOf(seen, factsOf(seen, text, null, new Map()), text, null, read({ do: 'close', markets: ['CL'], what: 'trade' }));
  expect(closes('close my oil please')).toMatchObject({ is: 'ask', replies: ['the CL short', 'the BRENTOIL long'] });
  expect(closes('mach mein öl zu')).toMatchObject({ is: 'ask' });
  expect(closes('close the oil short')).toMatchObject({ is: 'orders', orders: [{ line: 'close CL-PERP' }] });
  expect(closes('close my wti')).toMatchObject({ is: 'orders' });
});

// Catches: a needless question about a size that is the one the trade has.
it('turns a trade round where somebody says the size it has', () => {
  const flip = (size: string): SayOrder => ({ do: 'flip', markets: ['ETH'], size, size_is: 'position' });
  // 1.2 coins at 1580
  expect(hear('turn my eth round, same size', flip('1896')).is).toBe('orders');
  expect(hear('turn my eth round, 900 dollars', flip('900')).is).toBe('ask');
});

// Catches: an answer thrown away for the day in it, and a day told as "2026-12-23".
it('tells the days of the account in words', () => {
  const seen: Seen = { ...SEEN, beside: { ...SEEN.beside, opened: new Map([['ETH-PERP', new Date(2026, 11, 23, 8).getTime()]]) } },
    says = (say: string) =>
      heardOf(seen, factsOf(seen, 'since when', null, new Map()), 'since when', null, {
        kind: 'answer',
        orders: [],
        say,
        replies: [],
        aside: [],
      });
  expect(says('Your ETH trade is open since 2026-12-23.')).toEqual({ is: 'answer', say: 'Your ETH trade is open since 23 Dec.' });
  expect(says('Since 23 December.')).toMatchObject({ is: 'answer' });
  expect(says('Since 27 December.')).toEqual({ is: 'off' });
});

// Catches: a target a tenth higher that lies between two steps of its market, so that the review refuses it.
it('puts the price of a sum on a step of its market', () => {
  const h = hear('eth target 3.33 percent up from here', { do: 'protect', markets: ['ETH'], target: '1580+3.33%' });
  expect(h).toMatchObject({ orders: [{ line: 'ETH-PERP target 1632.6' }] });
});

// Catches: "dotsch koin" asked back as if no market had been named, or dash taken for doge.
it('knows a name by its sound', () => {
  expect(wordsOf('fünftausend dotsch koin kaufen').names('doge')).toBe(true);
  for (const other of ['dash', 'dose', 'dogma']) expect(wordsOf(other).names('dogecoin')).toBe(false);
});

// Catches: "close it, and then all that is free into …" with only the money of now, so that what the first order brings stays behind.
it('counts what the wishes before it set free as free', () => {
  const all = buy({ markets: ['LINK'], what: 'coin', size: '100', size_is: '% of free' });
  expect(lines('all that is free into link', all)).toEqual(['buy LINK-USDC $6180.55']);
  // The order for 0.02 BTC at 46500 holds 930 dollars back, at the 5x of its market a fifth of it.
  expect(lines('cancel the btc order, and then all that is free into link', { do: 'cancel', markets: ['BTC'], order: 1 }, all)[1]).toBe(
    'buy LINK-USDC $6366.55',
  );
});

// Catches: "take the waiting sale back, then sell all of it" asked about the part that is free now, or sold only that.
it('counts the coins of a sale that is taken back as free', () => {
  const seen: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, coins: [{ where: 'trading', market: 'LINK-USDC', amount: parse('45'), free: parse('30') }] },
      beside: {
        ...SEEN.beside,
        orders: [{ id: 'c', market: 'LINK-USDC', side: 'sell', size: '15', price: '9', role: null, stop: null, target: null, at: null }],
      },
    },
    all: SayOrder = { do: 'close', markets: ['LINK'], what: 'coin' },
    said = (text: string, ...orders: SayOrder[]) => heardOf(seen, factsOf(seen, text, null, new Map()), text, null, read(...orders));
  expect(said('sell all my link', all)).toMatchObject({ is: 'ask' });
  expect(said('cancel the link sale and sell all my link', { do: 'cancel', markets: ['LINK'], order: 1 }, all)).toMatchObject({
    is: 'orders',
    // Both can't go at once, and the row says so.
    orders: [{}, { line: 'sell exactly 45 LINK-USDC', after: true }],
  });
});

// Catches: "sell what isn't tied up" asked how much, though what is free is one figure; "sell all of it" may not become that.
it('sells the part of a coin that is free when that is what they said', () => {
  const seen: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, coins: [{ where: 'trading', market: 'LINK-USDC', amount: parse('45'), free: parse('30') }] },
      beside: {
        ...SEEN.beside,
        orders: [{ id: 'c', market: 'LINK-USDC', side: 'sell', size: '15', price: '9', role: null, stop: null, target: null, at: null }],
      },
    },
    said = (text: string) =>
      heardOf(
        seen,
        factsOf(seen, text, null, new Map()),
        text,
        null,
        read({ do: 'close', markets: ['LINK'], what: 'coin', size: '45-15', size_is: 'units' }),
      );
  expect(said("sell the link coins that aren't tied up in that other sale")).toMatchObject({ is: 'orders', orders: [{}] });
  expect(said('sell whatever link isnt tied up')).toMatchObject({ is: 'orders', orders: [{}] });
  expect(said('sell all the link coins')).toMatchObject({ is: 'ask' });
});

// Catches: "the actual coin" taken for the share of that name, which somebody holds: the order they said never came.
it('takes an everyday word for no market of theirs', () => {
  const COIN = market('xyz:COIN-PERP', 'COIN', 'Coinbase', 'perp', 10),
    seen: Seen = {
      ...SEEN,
      all: [...ALL, COIN],
      look: { ...SEEN.look, market: (id) => [...ALL, COIN].find((m) => m.id === id) ?? null },
      mine: {
        ...SEEN.mine,
        pos: [
          ...SEEN.mine.pos,
          { market: 'xyz:COIN-PERP', dir: 1, size: parse('3'), cost: parse('900'), lev: 3n * ONE, iso: null, stop: null, target: null },
        ],
      },
    },
    text = 'put 100 dollars into ether, the actual coin';
  expect(
    heardOf(
      seen,
      factsOf(seen, text, null, new Map()),
      text,
      null,
      read(buy({ markets: ['ETH'], what: 'coin', size: '100', size_is: 'position' })),
    ),
  ).toMatchObject({ is: 'orders', orders: [{ line: 'buy ETH-USDC $100' }] });
});

// Catches: "three thousand, no, five": the question lost its second answer, because nobody said "5000".
it('may ask for a thousand that was said in short', () => {
  const text = 'netflix short mit dreitausend, ach ne fünf, einer von beiden';
  expect(
    heardOf(SEEN, factsOf(SEEN, text, null, new Map()), text, null, {
      kind: 'ask',
      orders: [],
      say: 'Sollen es 3000 oder 5000 Dollar sein?',
      replies: ['3000 Dollar', '5000 Dollar', '7000 Dollar'],
      aside: [],
    }),
  ).toEqual({ is: 'ask', say: 'Sollen es 3000 oder 5000 Dollar sein?', replies: ['3000 Dollar', '5000 Dollar'] });
});

// Catches: "get my link out if it falls to 7", which our service can watch, answered with "a stop is only for open trades".
it('gives a coin its stop, and never a part of it', () => {
  const stop = (more: Partial<SayOrder>): SayOrder => ({ do: 'protect', markets: ['LINK'], what: 'coin', ...more }),
    sell = (more: Partial<SayOrder>): SayOrder => ({ do: 'close', markets: ['LINK'], what: 'coin', when_market: 'LINK', ...more });
  expect(lines('put a stop at 7 under my link', stop({ stop: '7' }))).toEqual(['LINK-USDC stop 7']);
  // It has no open trade there, so nothing else can be meant.
  expect(lines('link stop to 7', { do: 'protect', markets: ['LINK'], stop: '7' })).toEqual(['LINK-USDC stop 7']);
  expect(lines('all my link out if it falls to 7', sell({ when_price: '7' }))).toEqual(['LINK-USDC stop 7']);
  expect(lines('all my link out once it is at 9', sell({ when_price: '9' }))).toEqual(['sell LINK-USDC at 9']);
  expect(lines('half my link out once it is at 9', sell({ when_price: '9', size: '50', size_is: '% of it' }))).toEqual([
    'sell exactly 22.5 LINK-USDC at 9',
  ]);
  expect(lines('half my link out if it falls to 7', sell({ when_price: '7', size: '50', size_is: '% of it' }))).toBe('ask');
  // What it cost isn't known here.
  expect(lines('my link stop to where I got in', stop({ stop: 'entry' }))).toBe('ask');
});

// Catches: "10 percent of my free cash as margin, 3x" opened for a third of what was said.
it('takes a share of the money that is called the stake times the leverage', () => {
  const tenth = buy({ markets: ['BTC'], size: '10', size_is: '% of free', leverage: '3' });
  expect(lines('long btc, zehn prozent vom freien geld als marge, hebel 3', tenth)).toEqual(['long BTC-PERP $1854.16 3x']);
  expect(lines('long btc, zehn prozent vom freien geld, hebel 3', tenth)).toEqual(['long BTC-PERP $618.05 3x']);
});

// Catches: "cancel that one and put the money into …" asked which money.
it('counts what a cancelled order held back as its money', () => {
  expect(
    lines(
      'cancel the btc order and put what that frees into link',
      { do: 'cancel', markets: ['BTC'], order: 1 },
      buy({ markets: ['LINK'], what: 'coin', size: '100', size_is: 'proceeds', from: 1 }),
    )[1],
  ).toBe('buy LINK-USDC $186');
});

// Catches: "sell my worst coin" sold the one that lost the most dollars, where another lost the bigger part of itself.
it('asks which one is the worst where dollars and percent disagree', () => {
  const seen: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, coins: [...SEEN.mine.coins, { where: 'trading', market: 'ETH-USDC', amount: parse('1') }] },
      // Link lost 90 of 441 dollars, ether 120 of 1700.
      beside: {
        ...SEEN.beside,
        bought: new Map([
          ['LINK', { price: '9.8', at: 0 }],
          ['ETH', { price: '1700', at: 0 }],
        ]),
      },
    },
    sells = (text: string) =>
      heardOf(seen, factsOf(seen, text, null, new Map()), text, null, read({ do: 'close', markets: ['ETH'], what: 'coin' }));
  expect(sells('sell my worst coin')).toMatchObject({ is: 'ask', replies: ['ETH', 'LINK'] });
  expect(sells('sell my worst coin in dollars')).toMatchObject({ is: 'orders' });
});

// Catches: a market that somebody wants left alone asked about, and coins that can only be bought asked up or down.
it('asks nothing about what is left alone or can only go one way', () => {
  const link: SayOrder = { do: 'close', markets: ['LINK'], what: 'coin' };
  expect(lines('sell everything except bitcoin and ether', link)).toEqual(['sell LINK-USDC']);
  expect(lines('sell everything, bitcoin and ether', link)).toBe('ask');
  expect(lines('two ether as coins please', buy({ what: 'coin', size: '2', size_is: 'units' }))).toEqual(['buy exactly 2 ETH-USDC']);
  expect(
    lines(
      'put 600 dollars into ether for me, just the plain coin, nothing borrowed',
      buy({ what: 'coin', size: '600', size_is: 'position', leverage: '1' }),
    ),
  ).toEqual(['buy ETH-USDC $600']);
  expect(lines('put 600 dollars into ether, just the coin, no borrowing', buy({ what: 'coin', size: '600', size_is: 'position' }))).toEqual(
    ['buy ETH-USDC $600'],
  );
  expect(
    lines(
      '200 dollars into apple, but no borrowing',
      buy({ markets: ['AAPL'], what: 'coin', size: '200', size_is: 'position', leverage: '1' }),
    ),
  ).toEqual(['long xyz:AAPL-PERP $200 1x']);
  expect(lines('two ether please, three x', buy({ size: '2', size_is: 'units', leverage: '3' }))).toBe('ask');
  expect(wordsOf('wenn der Ölpreis fällt').names('Öl')).toBe(true);
});

// Catches: a question about something that was said: a time taken for a share, pieces that nobody could pay, the profit of the trade they close.
it('asks nothing that the words and the account settle', () => {
  const link = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['LINK'], what: 'coin', ...more });
  expect(lines('half time so quick one buy me two hundred bucks of link', link({ size: '200', size_is: 'position' }))).toEqual([
    'buy LINK-USDC $200',
  ]);
  expect(lines('half of it, buy me two hundred bucks of link', link({ size: '200', size_is: 'position' }))).toBe('ask');
  // 3,000 ether are 4.7 million, 3 of them can be had at 5x. Nobody counts them in thousands, but somebody may have said the wrong number.
  expect(lines('long 3k eth', buy({ size: '3000', size_is: 'position' }))).toEqual(['long ETH-PERP $3000']);
  expect(lines('long 3000 eth', buy({ size: '3000', size_is: 'position' }))).toBe('ask');
  expect(lines('long 3 eth', buy({ size: '3', size_is: 'position' }))).toBe('ask');
  const btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], ...more });
  expect(lines('long 200 dollars of btc, max leverage', btc({ size: '200', size_is: 'position', leverage: 'max' }))).toEqual([
    'long BTC-PERP $200 40x',
  ]);
  expect(lines('long 200 dollars of btc', btc({ size: '200', size_is: 'position', leverage: 'max' }))).toBe('ask');

  const seen: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, pos: [{ ...SEEN.mine.pos[0]!, profit: parse('212.4') }] },
      beside: {
        ...SEEN.beside,
        ended: [{ market: 'BTC-PERP', side: 'long', size: '0.02', entry: '45000', exit: '47000', result: '40', openedAt: 0, closedAt: 1 }],
      },
    },
    said = (text: string, ...orders: SayOrder[]) => {
      const h = heardOf(seen, factsOf(seen, text, null, new Map()), text, null, read(...orders));
      return h.is === 'orders' ? h.orders.map((o) => o.line) : h.is;
    },
    close: SayOrder = { do: 'close', markets: ['ETH'], what: 'trade' };
  expect(said('close ether and put the profit into link', close, link({ size: '212.4', size_is: 'position' }))[1]).toBe(
    'buy LINK-USDC $212.4',
  );
  expect(said('close ether and put a bit into link', close, link({ size: '212.4', size_is: 'position' }))).toBe('ask');
  // The bitcoin trade that ended was a long.
  const again = (side: 'long' | 'short') => btc({ side, size: '0.02', size_is: 'units' });
  expect(said('the same bitcoin trade as last week, just the other way round', again('short'))).toEqual(['short exactly 0.02 BTC-PERP']);
  expect(said('the same bitcoin trade as last week, just the other way round', again('long'))).toBe('ask');
});

// Catches: a bare number taken for so many coins, all of it sold where "a bit" was said, and a half that is only somebody half asleep.
it('takes no bare number for coins, and no bit for all of it', () => {
  const link = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['LINK'], what: 'coin', ...more });
  expect(lines('buy 20 no wait make it 12 of chainlink', link({ size: '12', size_is: 'units' }))).toBe('ask');
  expect(lines('buy 12 coins of chainlink', link({ size: '12', size_is: 'units' }))).toEqual(['buy exactly 12 LINK-USDC']);
  expect(lines('buy 0.4 of ethereum as coins', buy({ what: 'coin', size: '0.4', size_is: 'units' }))).toEqual(['buy exactly 0.4 ETH-USDC']);
  const sell: SayOrder = { do: 'close', markets: ['LINK'], what: 'coin' };
  expect(lines('verkauf mal ein bisschen was vom link', sell)).toBe('ask');
  expect(lines('sell a bit of my link', sell)).toBe('ask');
  expect(lines('sell my link, it is a bit late', sell)).toEqual(['sell LINK-USDC']);
  expect(lines('im half asleep, buy me 200 dollars of link', link({ size: '200', size_is: 'position' }))).toEqual(['buy LINK-USDC $200']);
});

// Catches: figures said in another way that got lost, free money taken for a stake, and an order for what a page shows that nobody pointed at.
it('hears figures however they are said, and takes nothing for named that only stands on the page', () => {
  const link = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['LINK'], what: 'coin', ...more }),
    btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], what: 'trade', ...more });
  expect(
    lines(
      'once bitcoin breaks 51k get me in long, five grand, stop 49 and a half',
      btc({ size: '5000', size_is: 'position', stop: '49500', when_market: 'BTC', when_price: '51000' }),
    ),
  ).toEqual(['if BTC-PERP rises to 51000 long BTC-PERP $5000 stop 49500']);
  expect(lines('long eth für 200 dollar, stop bei eins fünf null null', buy({ size: '200', size_is: 'position', stop: '1500' }))).toEqual([
    'long ETH-PERP $200 stop 1500',
  ]);
  expect(
    lines(
      'für 600 dollar bitcoin long und für 400 link als coins',
      btc({ size: '600', size_is: 'position' }),
      link({ size: '400', size_is: 'position' }),
    ),
  ).toEqual(['long BTC-PERP $600', 'buy LINK-USDC $400']);
  expect(
    lines('take two thirds off the ether', { do: 'close', markets: ['ETH'], what: 'trade', size: '200/3', size_is: '% of it' }),
  ).not.toBe('ask');
  expect(lines('take a half off the ether', { do: 'close', markets: ['ETH'], what: 'trade', size: '200/3', size_is: '% of it' })).toBe(
    'ask',
  );
  expect(lines('long eth für 200 dollar, stop bei eins null acht fünf', buy({ size: '200', size_is: 'position', stop: '1085' }))).toEqual([
    'long ETH-PERP $200 stop 1085',
  ]);
  // A tenth of 6,180.55 is the whole trade, and no stake that is multiplied.
  const tenth = btc({ size: '10', size_is: '% of free', own: 'von meinem freien geld', leverage: '10' });
  expect(lines('bitcoin long mit zehn prozent von meinem freien geld, leverage 10', tenth)).toEqual(['long BTC-PERP $618.05 10x']);
  expect(lines('bitcoin long mit zehn prozent von meinem freien geld als margin, leverage 10', { ...tenth, own: 'als margin' })).toEqual([
    'long BTC-PERP $6180.55 10x',
  ]);
  expect(lines('mach einen schort auf bitcoin für 200 dollar', btc({ side: 'short', size: '200', size_is: 'position' }))).toEqual([
    'short BTC-PERP $200',
  ]);
  // They have a trade in ether and coins of link.
  const at = (text: string, o: SayOrder): string => {
    const here = 'LINK-USDC',
      h = heardOf(SEEN, factsOf(SEEN, text, here, new Map()), text, here, read(o));
    return h.is === 'orders' ? h.orders[0]!.line : h.is;
  };
  const sell: SayOrder = { do: 'close', markets: ['LINK'], what: 'coin', size: '100', size_is: 'position' };
  expect(at('verkauf mal hundert dollar davon', sell)).toBe('ask');
  expect(at('verkauf mal hundert dollar von dem hier', sell)).toBe('sell $100 LINK-USDC');
  // What is only bought in the same sentence can be sold after it.
  const none: Seen = { ...SEEN, mine: { ...SEEN.mine, coins: [] } },
    words = 'buy 10 link as coins and then put a sell on it at 9 dollars',
    h = heardOf(
      none,
      factsOf(none, words, null, new Map()),
      words,
      null,
      read(link({ size: '10', size_is: 'units' }), { do: 'close', markets: ['LINK'], what: 'coin', limit: '9' }),
    );
  expect(h.is === 'orders' && h.orders).toMatchObject([{ line: 'buy exactly 10 LINK-USDC' }, { line: 'sell LINK-USDC at 9', after: true }]);
  expect(
    heardOf(none, factsOf(none, words, null, new Map()), words, null, read({ do: 'close', markets: ['LINK'], what: 'coin', limit: '9' }))
      .is,
  ).toBe('ask');
});

// Catches: a stop moved on the open trade where the order that waits has one too, names and figures heard a little wrong, and a question that lost its words.
it('asks whose stop it is, and hears glued and split words', () => {
  const both: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, pos: [{ ...SEEN.mine.pos[0]!, stop: { price: parse('1400') } }] },
      beside: {
        ...SEEN.beside,
        orders: [
          { id: 'c', market: 'ETH-PERP', side: 'buy', size: '1', price: '1500', role: 'entry', stop: '1300', target: null, at: null },
        ],
      },
    },
    said = (text: string, ...orders: SayOrder[]) => heardOf(both, factsOf(both, text, null, new Map()), text, null, read(...orders)),
    stop: SayOrder = { do: 'protect', markets: ['ETH'], what: 'trade', stop: '1450' };
  const asked = said('setz den ether stop mal auf 1450', stop);
  expect(asked).toMatchObject({ is: 'ask', replies: ['of the open trade', 'of the waiting order'] });
  expect(said('setz den ether stop mal auf 1450, of the open trade', stop)).toMatchObject({
    is: 'orders',
    orders: [{ line: 'ETH-PERP stop 1450' }],
  });
  expect(lines('setz den ether stop mal auf 1450', stop)).toEqual(['ETH-PERP stop 1450']);
  expect(said('setz den ether stop auf meinen einstieg', { ...stop, stop: 'entry' })).not.toMatchObject({
    replies: ['of the open trade', 'of the waiting order'],
  });

  const aapl = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['AAPL'], ...more });
  expect(lines('go long on apple for fifteen hundred four x', aapl({ size: '1500', size_is: 'position', leverage: '4' }))).toEqual([
    'long xyz:AAPL-PERP $1500 4x',
  ]);
  expect(
    lines('den bitcoin kauf von 46500 auf 45tausend runtersetzen', { do: 'change', markets: ['BTC'], limit: '45000', order: 1 }),
  ).toMatchObject([{ do: 'change order', orderId: 'a', price: '45000' }]);
  expect(wordsOf('long auf pallentier').names('Palantir') && wordsOf('go long on pal and tier').names('Palantir')).toBe(true);
  expect(wordsOf('long auf palladium').names('Palantir')).toBe(false);
  expect(
    lines(
      'if bitcoin drops to 47k open a short for a thousand, 5x',
      buy({
        markets: ['BTC'],
        side: 'short',
        size: '1000',
        size_is: 'position',
        leverage: '5',
        limit: '',
        when_market: 'BTC',
        when_price: '47000',
      }),
    ),
  ).toEqual(['if BTC-PERP falls to 47000 short BTC-PERP $1000 5x']);
  const text = 'verkauf mal ein paar von meinen link',
    how = heardOf(SEEN, factsOf(SEEN, text, null, new Map()), text, null, {
      kind: 'ask',
      orders: [],
      say: 'Wie viele LINK willst du verkaufen? Frei sind also 33.',
      replies: [],
      aside: [],
    });
  expect(how).toMatchObject({ is: 'ask', say: 'Wie viele LINK willst du verkaufen?' });
});

// Catches: a side nobody said, taken from "want" and from "in two minutes", and a question which stop is meant where only one trade has an entry.
it('takes no side from words that say none', () => {
  const btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], size: '500', size_is: 'position', ...more });
  expect(lines('i want 500 dollars on bitcoin with 5x, gotta be back in two minutes', btc({ leverage: '5' }))).toBe('ask');
  expect(lines('setz mal 500 dollar auf bitcoin', btc({}))).toBe('ask');
  expect(lines('mach mir nen trade auf bitcoin für 500 dollar dreifach', btc({ leverage: '3' }))).toBe('ask');
  expect(lines('start me a trade in bitcoin, 500 dollars at 3x', btc({ leverage: '3' }))).toBe('ask');
  expect(lines('bitcoin 500 dollars mit hebel fünf bitte', btc({ leverage: '5' }))).toBe('ask');
  expect(lines('put 500 dollars into bitcoin with 5x', btc({ leverage: '5' }))).toEqual(['long BTC-PERP $500 5x']);
  expect(lines('put 500 dollars on bitcoin going up', btc({}))).toEqual(['long BTC-PERP $500']);
  expect(lines('500 dollar short auf bitcoin', btc({ side: 'short' }))).toEqual(['short BTC-PERP $500']);
  expect(lines('whack another five hundred on that ether I have got running', buy({ size: '500', size_is: 'position' }))).toEqual([
    'long ETH-PERP $500',
  ]);
  expect(lines('hol mir mal three hundred ethereum for the road', buy({ what: 'coin', size: '300', size_is: 'position' }))).toBe('ask');
  expect(lines('beim ether setz das ziel auf achtzehnhundert', { do: 'protect', markets: ['ETH'], target: '1800' })).toEqual([
    'ETH-PERP target 1800',
  ]);
  expect(lines('beim ether setz das ziel auf einundzwanzighundert', { do: 'protect', markets: ['ETH'], target: '2100' })).toEqual([
    'ETH-PERP target 2100',
  ]);
  expect(wordsOf('short auf naß deck').names('Nasdaq') && wordsOf('dollar heip kaufen').names('Hype')).toBe(true);
  expect(wordsOf('ein stück silber').names('Litecoin')).toBe(false);
});

// Catches: "so that fifty dollars of profit stay" as a stop that loses fifty.
it('keeps a profit with a stop above where they got in, and only where the price is beyond it', () => {
  // A long of 2 at 1500, and the price is 1580: 160 ahead.
  const ahead: Seen = {
      ...SEEN,
      mine: { ...SEEN.mine, pos: [{ ...SEEN.mine.pos[0]!, size: parse('2'), cost: parse('3000') }] },
    },
    said = (text: string, stop: string) => {
      const h = heardOf(
        ahead,
        factsOf(ahead, text, null, new Map()),
        text,
        null,
        read({ do: 'protect', markets: ['ETH'], what: 'trade', stop }),
      );
      return h.is === 'orders' ? h.orders[0]!.line : h.is;
    };
  expect(said('setz den ether stop so dass mir fünfzig dollar gewinn bleiben', 'gain 50')).toBe('ETH-PERP stop 1525');
  expect(said('ether stop so that i lose fifty dollars at most', 'loss 50')).toBe('ETH-PERP stop 1475');
  expect(said('setz den ether stop so dass mir 200 dollar gewinn bleiben', 'gain 200')).toBe('ask');
  expect(lines('long ether 200 dollar, stop bei fünfzig dollar gewinn', buy({ size: '200', size_is: 'position', stop: 'gain 50' }))).toBe(
    'ask',
  );
});

// Catches: a version of the sentence ready to confirm after it was taken back, and two thousand coins where two thousand dollars may be meant.
it('asks where the last version was taken back, and where a bare number can be money', () => {
  const silver = (text: string) =>
    heardOf(SEEN, factsOf(SEEN, text, null, new Map()), text, null, {
      ...read(buy({ markets: ['BTC'], side: 'short', size: '700', size_is: 'position' })),
      aside: ['ether', '400'],
    }).is;
  expect(silver('ether short für 400 ach ne doch lieber bitcoin oder halt warte ne siebenhundert')).toBe('ask');
  expect(silver('ether short für 400 ach ne doch lieber bitcoin oder halt warte ne siebenhundert, bitcoin 700')).toBe('orders');
  expect(silver('ether short für 400, ach ne, doch lieber bitcoin, siebenhundert')).toBe('orders');
  const link = (size: string): SayOrder => buy({ markets: ['LINK'], what: 'coin', size, size_is: 'units' });
  expect(lines('hol mir mal 700 link, is for the long run', link('700'))).toBe('ask');
  expect(lines('hol mir mal 700 link coins', link('700'))).toEqual(['buy exactly 700 LINK-USDC']);
  expect(lines('hol mir mal 100 link', link('100'))).toEqual(['buy exactly 100 LINK-USDC']);
});

// Catches: figures and words that were understood and then asked for once more.
it('takes a figure as it was written, and the size or the own money of the trade that is closed', () => {
  const btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], size: '5k', size_is: 'position', ...more });
  expect(lines('put 5k on bitcoin going up, stop at 48 komma 5k', btc({ stop: '48.5k' }))).toEqual(['long BTC-PERP $5000 stop 48500']);
  const ether: SayOrder = { do: 'close', markets: ['ETH'], what: 'trade' };
  // 1.2 at 1580.
  expect(
    lines(
      'close den ether und geh dafür in derselben größe short auf bitcoin, hebel 5',
      ether,
      btc({ side: 'short', size: '1896', leverage: '5' }),
    ),
  ).toEqual(['close ETH-PERP', 'short BTC-PERP $1896 5x']);
  const facts = factsOf(SEEN, 'wie viel hebel geht bei bitcoin', null, new Map());
  expect(facts.markets.flatMap((m) => (m.most ? [`${m.market} ${m.most}`] : []))).toEqual(['BTC 40']);
});

// Catches: a question about something that the sentence or the account did say.
it('does not ask for what was said in other words', () => {
  // The one short they have, without its name.
  const short: Seen = { ...SEEN, mine: { ...SEEN.mine, pos: [{ ...SEEN.mine.pos[0]!, dir: -1 }] } },
    said = (s: Seen, text: string, ...orders: SayOrder[]) => {
      const h = heardOf(s, factsOf(s, text, null, new Map()), text, null, read(...orders));
      return h.is === 'orders' ? h.orders.map((o) => o.line) : h.is;
    };
  expect(
    said(short, 'put another hundred on that short i have got running', buy({ side: 'short', size: '100', size_is: 'position' })),
  ).toEqual(['short ETH-PERP $100']);
  const btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], side: 'short', ...more });
  expect(
    lines('can you short bitcoin for me, half of one, twenty times leverage', btc({ size: '0.5', size_is: 'units', leverage: '20' })),
  ).toEqual(['short exactly 0.5 BTC-PERP 20x']);
  expect(lines('short half my money on bitcoin', btc({ size: '0.5', size_is: 'units' }))).toBe('ask');
  expect(
    lines(
      'bitcoin short mit zweihundertfuffzig dollar eigenem geld hebel zwei',
      btc({ size: '250', size_is: 'margin', own: 'eigenem geld', leverage: '2' }),
    ),
  ).toEqual(['short BTC-PERP $500 2x']);
  expect(wordsOf('short tessler').names('Tesla') && !wordsOf('short tessler').names('Tether')).toBe(true);
  // The coins that the sentence itself buys are sold at a price, and not looked for in the account.
  const none: Seen = { ...SEEN, mine: { ...SEEN.mine, coins: [] } };
  expect(
    said(
      none,
      'buy 500 worth of link coins now, then sell those again if link gets to 9',
      buy({ markets: ['LINK'], what: 'coin', size: '500', size_is: 'position' }),
      { do: 'protect', markets: ['LINK'], what: 'coin', target: '9' },
    ),
  ).toEqual(['buy LINK-USDC $500', 'sell LINK-USDC at 9']);
});

// Catches: pieces taken for dollars, the stake for the whole trade, and money for a trade in trouble taken for a bigger one.
it('asks where a few words can mean two orders, and only there', () => {
  const link = (size: string): SayOrder => ({ do: 'close', markets: ['LINK'], what: 'coin', size, size_is: 'units' });
  expect(lines('sell 20 vom link bitte, brauch a bissl luft', link('20'))).toBe('ask');
  expect(lines('sell 20 of the link coins', link('20'))).toEqual(['sell exactly 20 LINK-USDC']);
  expect(lines('sell 20 of my link', link('20'))).toEqual(['sell exactly 20 LINK-USDC']);
  const btc = (more: Partial<SayOrder>): SayOrder => buy({ markets: ['BTC'], leverage: '10', ...more });
  expect(lines('bitcoin long mit dreihundert dollar marsch zehnfach', btc({ size: '300', size_is: 'position' }))).toBe('ask');
  expect(lines('bitcoin long mit dreihundert dollar marsch zehnfach', btc({ size: '300', size_is: 'margin', own: 'marsch' }))).toEqual([
    'long BTC-PERP $3000 10x',
  ]);
  expect(lines('get me in bitcoin for 1200 long at for times leverage', btc({ size: '1200', size_is: 'position', leverage: '4' }))).toEqual(
    ['long BTC-PERP $1200 4x'],
  );
  const ether = buy({ size: '200', size_is: 'position' });
  expect(lines('schieb mal 200 dollar extra in den ether long rein, der drückt mich', ether)).toBe('ask');
  expect(lines('schieb mal 200 dollar extra in den ether long rein, der drückt mich, make the long bigger', ether)).toEqual([
    'long ETH-PERP $200',
  ]);
  expect(lines('schieb mal 200 dollar extra in den ether long rein, der läuft', ether)).toEqual(['long ETH-PERP $200']);
  const text = 'long bitcoin for seven hundred, no, nine, or was seven better',
    h = heardOf(SEEN, factsOf(SEEN, text, null, new Map()), text, null, {
      kind: 'ask',
      orders: [],
      say: 'Is it 700 or 900 dollars?',
      replies: ['700 dollars', '900 dollars'],
      aside: [],
    });
  expect(h).toMatchObject({ is: 'ask', say: 'Is it 700 or 900 dollars?', replies: ['700 dollars', '900 dollars'] });
});

// Catches: an amount, a price or a part that was said in full and is asked for all the same, and half of what they have taken for half a piece.
it('takes half a piece, a price before a comma and a third in decimals for what they are', () => {
  const half = buy({ size: '0.5', size_is: 'units', leverage: '3', stop: '4%' });
  expect(lines('half an ether long, three times leverage, stop four percent under', half)).toEqual([
    'long exactly 0.5 ETH-PERP 3x stop 4%',
  ]);
  expect(lines('half of my ether long, three times leverage, stop four percent under', half)).toBe('ask');
  expect([...wordsOf('when it drops to seven twenty, four grand').figures]).toContain(parse('7.2'));
  const third: SayOrder = { do: 'close', markets: ['ETH'], what: 'trade', size: '33.333333', size_is: '% of it' };
  expect(lines('that trade, sell a third of it', third)).toEqual(lines('that trade, sell a third of it', { ...third, size: '100/3' }));
  expect(lines('that trade, sell some of it', third)).toBe('ask');
  expect(lines('stock ether um 200 dollar auf', buy({ size: '200', size_is: 'position' }))).toEqual(['long ETH-PERP $200']);
  // The 500 belongs to the name, also as somebody hears it.
  const heard = wordsOf('nimm 400 dollar und geh long auf den es und pe fünfhundert', ['S und P 500']);
  expect(heard.told.map((x) => x.means[0])).toEqual([parse('400')]);
  expect(heard.counted.some((x) => x.means.includes(parse('500')))).toBe(false);
  expect(heard.names('sundp')).toBe(true);
  // As many pieces as they have, when they say so, and a figure of the account that nobody speaks of isn't taken.
  const mine = { ...SEEN.mine, pos: [], coins: [{ where: 'trading', market: 'ETH-USDC', amount: parse('0.4') }] } as Seen['mine'],
    short = (text: string) =>
      heardOf(
        { ...SEEN, mine },
        factsOf({ ...SEEN, mine }, text, null, new Map()),
        text,
        null,
        read(buy({ side: 'short', size: '0.4', size_is: 'units' })),
      );
  expect(short('open an ether short, exactly as big as what we own')).toMatchObject({ orders: [{ line: 'short exactly 0.4 ETH-PERP' }] });
  expect(short('open an ether short').is).toBe('ask');
});

// Catches: "buy it at 1500, post only" as an order without it, which then may pay the higher fee they wanted to avoid.
it('asks about “post only” and whatever else no order here can hold', () => {
  const now = buy({ size: '600', size_is: 'position', stop: 'none' });
  for (const [text, word] of [
    ['long ether for 600 dollars post only without a stop', 'post only'],
    ['long ether with 600 dollars and a trailing stop would be nice', 'trailing'],
    ['long ether with 600 dollars in four orders without a stop', 'in four orders'],
    ['long ether with 600 dollars isolated, no stop', 'isolated'],
  ] as const) {
    expect(hear(text, now)).toMatchObject({ is: 'ask', replies: [`without ${word}`] });
    // Their answer goes behind the sentence, and is an answer.
    expect(hear(answered(text, `without ${word}`), now)).toMatchObject({ is: 'orders', orders: [{ line: 'long ETH-PERP $600 no stop' }] });
  }
  // The model asked by itself, and they answered: nobody asks a second time.
  expect(hear('long ether for 600 dollars with a trailing stop, without a stop', now)).toMatchObject({ is: 'orders' });
  // It says which one, and closing makes nothing new.
  expect(hear('close my isolated ether trade please', { do: 'close', markets: ['ETH'], what: 'trade' })).toMatchObject({ is: 'orders' });
});
