import { parseAmount } from '@intafaced/ledger-client/money';
import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ADDRESS, FakeExchange, order, place, position } from './fake-exchange.testkit.js';
import { AccountReader, type PublicAccount } from './index.js';

const amount = parseAmount;
let exchange: FakeExchange;
let reader: AccountReader;
let seen: (PublicAccount | string)[];

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  exchange = new FakeExchange();
  reader = new AccountReader({ connect: exchange.connect });
  seen = [];
});
afterEach(() => {
  reader.close();
  vi.useRealTimers();
});

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const last = (): PublicAccount => {
  const account = seen.at(-1);
  if (account === undefined || typeof account === 'string') throw new Error(`no account is shown: ${account}`);
  return account;
};
function follow(): () => void {
  return reader.follow(ADDRESS, { onAccount: (account) => seen.push(account), onAway: (why) => seen.push(why) });
}
async function open(...show: Parameters<(typeof exchange)['last']['show']>): Promise<void> {
  exchange.last.onopen?.();
  exchange.last.show(...show);
  await settle();
}

it('shows an account as the exchange does, and only once positions and orders are both there', async () => {
  follow();
  exchange.last.onopen?.();
  const lists = [
    place('', [position('BTC', '-0.5'), position('ETH', '0.0')]),
    place('xyz', [position('xyz:TSLA', '3', { liquidationPx: null, leverage: { type: 'isolated', value: 5 } })]),
  ];
  exchange.last.say('allDexsClearinghouseState', { user: ADDRESS, clearinghouseStates: lists });
  expect(seen).toEqual([]);
  const waiting = order({ oid: 8, isTrigger: false, sz: '2', reduceOnly: false, isPositionTpsl: false, orderType: 'Limit' });
  exchange.last.show(lists, { orders: [order({ side: 'B' }), waiting], sliced: [[5, { coin: 'SOL', reduceOnly: false }]] });
  await settle();
  const { places, orders, slicedOrders, terms } = last();
  expect(
    places.map(({ list, positions }) => [
      list,
      positions.map(({ coin, side, size, forcedClose, marginOwn }) => [coin, side, size, forcedClose, marginOwn]),
    ]),
  ).toEqual([
    ['', [['BTC', 'short', amount('0.5'), amount('80.5'), false]]],
    ['xyz', [['xyz:TSLA', 'long', amount('3'), null, true]]],
  ]);
  expect(orders.map(({ kind, side, size, trigger, closesOnly }) => [kind, side, size, trigger, closesOnly])).toEqual([
    ['stop', 'buy', 0n, amount('90'), true],
    ['limit', 'sell', amount('2'), null, false],
  ]);
  expect(slicedOrders).toEqual([{ id: '5', coin: 'SOL', closesOnly: false }]);
  // 2,000 dollars less the two open profits of 50 each.
  expect(terms).toEqual({
    role: 'person',
    marginMode: 'by list',
    tradingKeys: [],
    dollars: amount('1900'),
    loans: 0n,
    subAccountsInUse: 0,
    fullMarkets: [],
  });
});

it('news about another account is never taken for this one’s', async () => {
  follow();
  await open([place('', [])], { user: `0x${'cd'.repeat(20)}` });
  expect(seen).toEqual([]);
});

it('only the exchange’s own words make a stop, and only its own word makes one for the whole position', async () => {
  follow();
  const part = { sz: '1', isPositionTpsl: false };
  const kinds: [Parameters<typeof order>[0], string][] = [
    [{}, 'stop'],
    [{ ...part, orderType: 'Stop Limit' }, 'stop limit'],
    [{ ...part, orderType: 'Take Profit Market' }, 'target'],
    [{ ...part, orderType: 'Take Profit Limit' }, 'target limit'],
    [{ ...part, orderType: 'Limit', isTrigger: false }, 'limit'],
    [{ orderType: 'Trailing Market' }, 'unknown'],
    [{ orderType: 'Stop SomethingElse' }, 'unknown'],
    [{ orderType: 'stop market' }, 'unknown'],
    [{ isTrigger: null }, 'unknown'],
    [{ ...part, isTrigger: false }, 'unknown'],
    // No size, and nobody says that it is for the whole position.
    [{ isPositionTpsl: false }, 'unknown'],
  ];
  await open([place('', [position('BTC', '1')])], { orders: kinds.map(([more]) => order(more)) });
  expect(last().orders.map(({ kind, triggersLimit }) => (triggersLimit ? `${kind} limit` : kind))).toEqual(kinds.map(([, kind]) => kind));
});

it.each([
  ['a position without its size', [place('', [position('BTC', 'much')])], []],
  ['a position with an unknown kind of margin', [place('', [position('BTC', '1', { leverage: { type: 'new', value: 3 } })])], []],
  ['an order without a side', [place('', [position('BTC', '1')])], [order({ side: null })]],
])('%s: nothing is shown any more', async (_, places, orders) => {
  follow();
  await open([place('', [position('BTC', '1')])]);
  expect(last().places).toHaveLength(1);
  exchange.last.show(places, { orders });
  await settle();
  expect(seen.at(-1)).toBe('unreadable');
});

it('a lost connection says so at once, and nothing old comes back with the new one', async () => {
  follow();
  await open([place('', [position('BTC', '1')])]);
  exchange.last.close();
  expect(seen.at(-1)).toBe('no connection');
  const before = seen.length;
  await settle(500);
  const socket = exchange.last;
  expect(exchange.sockets).toHaveLength(2);
  socket.onopen?.();
  expect(socket.sent.map(({ subscription }) => subscription?.type)).toEqual(['allDexsClearinghouseState', 'openOrders', 'twapStates']);
  socket.say('openOrders', { user: ADDRESS, orders: [] });
  await settle();
  expect(seen).toHaveLength(before);
  socket.show([place('', [position('BTC', '2')])]);
  expect(last().places[0]!.positions[0]!.size).toBe(amount('2'));
});

it('a line that dies without a word is given up after 45 seconds at the most', async () => {
  follow();
  await open([place('', [position('BTC', '1')])]);
  await settle(45_000);
  expect(seen).toContain('no connection');
  expect(exchange.sockets[0]!.closed).toBe(true);
});

it('a connection that never opens is given up for a new one, and what is asked meanwhile fails in the end', async () => {
  const book = reader.book('BTC').catch((error: Error) => error.message);
  await settle(6_000);
  expect(exchange.sockets[0]!.closed).toBe(true);
  await settle(500);
  expect(exchange.sockets).toHaveLength(2);
  await settle(20_000);
  expect(await book).toMatch(/can’t be reached/);
});

it('a computer that slept takes nothing that waited meanwhile for news', async () => {
  const heard: string[] = [];
  reader.followPrice('BTC', ({ mark }) => heard.push(String(mark)));
  exchange.last.onopen?.();
  const price = (markPx: string) => exchange.last.say('activeAssetCtx', { coin: 'BTC', ctx: { markPx, oraclePx: '7', funding: '0' } });
  price('7');
  // The lid was closed: no timer ran, and what the exchange sent waits.
  vi.setSystemTime(Date.now() + 10 * 60_000);
  price('6');
  expect(heard).toEqual([String(amount('7'))]);
  expect(exchange.sockets[0]!.closed).toBe(true);
  await settle(500);
  expect(exchange.sockets).toHaveLength(2);
  exchange.last.onopen?.();
  price('5');
  expect(heard).toEqual([String(amount('7')), String(amount('5'))]);
});

it('what the exchange doesn’t answer stays unknown, and is asked again', async () => {
  exchange.answers = ({ type }) => {
    if (type === 'extraAgents') throw new Error('something is wrong');
    return exchange.account[type];
  };
  follow();
  await open([place('', [position('BTC', '1')])]);
  expect(last().terms.tradingKeys).toBeNull();
  expect(last().terms.role).toBe('person');
  exchange.answers = ({ type }) => (type === 'extraAgents' ? [{ name: 'bot', address: '0x1', validUntil: 5 }] : exchange.account[type]);
  await settle(30_000);
  expect(last().terms.tradingKeys).toEqual([{ id: '0x1/bot', name: 'bot', untilMs: 5 }]);
});

it('what was known a quarter of an hour ago is not known any more', async () => {
  follow();
  await open([place('', [position('BTC', '1')])]);
  exchange.answers = () => {
    throw new Error('something is wrong');
  };
  for (let half = 0; half < 32; half += 1) {
    await settle(30_000);
    exchange.last.show([place('', [position('BTC', '1')])]);
  }
  expect(last().terms).toEqual({
    role: null,
    marginMode: null,
    tradingKeys: null,
    dollars: null,
    loans: null,
    subAccountsInUse: null,
    fullMarkets: null,
  });
});

it('after a trade the dollars are unknown until they are read again', async () => {
  follow();
  await open([place('', [position('BTC', '1')])]);
  expect(last().terms.dollars).toBe(amount('1950'));
  exchange.answers = () => undefined;
  const now = [place('', [position('BTC', '3', { unrealizedPnl: '-10' })])];
  exchange.last.show(now);
  await settle();
  exchange.last.show(now);
  expect(last().terms.dollars).toBeNull();
  exchange.answers = ({ type }) => exchange.account[type];
  exchange.account.spotClearinghouseState = { balances: [{ coin: 'USDC', total: '1500' }] };
  await settle(10_000);
  expect(last().terms.dollars).toBe(amount('1510'));
});

it('after a trade nothing is shown until the orders and the money are read again, asked for every ten seconds at the most', async () => {
  follow();
  const places = (size: string) =>
    exchange.last.say('allDexsClearinghouseState', { user: ADDRESS, clearinghouseStates: [place('', [position('BTC', size)])] });
  const asked = () =>
    exchange.last.sent.filter(({ method, subscription }) => method === 'subscribe' && subscription?.type === 'openOrders').length;
  await open([place('', [position('BTC', '1')])], { orders: [order()] });
  places('1');
  expect(last().orders).toHaveLength(1);
  expect(asked()).toBe(1);
  places('2');
  expect(seen.at(-1)).toBe('changed');
  expect(asked()).toBe(2);
  // Another trade before they are here: what comes now may be from between the two.
  places('3');
  await settle();
  exchange.last.say('openOrders', { user: ADDRESS, orders: [order()] });
  await settle(9_000);
  expect(seen.at(-1)).toBe('changed');
  expect(asked()).toBe(2);
  exchange.account.spotClearinghouseState = { balances: [{ coin: 'USDC', total: '1500' }] };
  await settle(1_000);
  expect(asked()).toBe(3);
  exchange.last.say('openOrders', { user: ADDRESS, orders: [] });
  expect(last()).toMatchObject({ orders: [], places: [{ positions: [{ size: amount('3') }] }], terms: { dollars: amount('1450') } });
});

it('orders that were on their way before the exchange began to read them again are never taken for the new ones', async () => {
  follow();
  await open([place('', [position('BTC', '1')])], { orders: [order()] });
  exchange.last.say('allDexsClearinghouseState', { user: ADDRESS, clearinghouseStates: [place('', [position('BTC', '2')])] });
  exchange.last.say('openOrders', { user: ADDRESS, orders: [order()] });
  expect(seen.at(-1)).toBe('changed');
  await settle();
  exchange.last.say('openOrders', { user: ADDRESS, orders: [] });
  expect(last().orders).toEqual([]);
});

it('an account is as old as the exchange says, also where this computer’s clock is a little off', async () => {
  follow();
  const said = (secondsAgo: number) => exchange.last.show([place('', [position('BTC', '1')], Date.now() - secondsAgo * 1_000)]);
  exchange.last.onopen?.();
  said(20);
  expect(last().atMs).toBe(Date.now());
  said(65);
  expect(last().atMs).toBe(Date.now() - 45_000);
  exchange.last.close();
  await settle(500);
  exchange.last.onopen?.();
  // Nobody knows here whether the clock is wrong or the answer old. It counts as old.
  for (const [seconds, old] of [
    [600, 600],
    [-600, 600],
  ] as const) {
    said(seconds);
    expect(last().atMs).toBe(Date.now() - old * 1_000);
  }
});

it('a coin bought with the dollars behind the positions counts as a trade, and one from before doesn’t', async () => {
  exchange.account.userAbstraction = 'unifiedAccount';
  reader.follow(ADDRESS, { onAccount: (account) => seen.push(account), onAway: (why) => seen.push(why), onFills() {} });
  await open([place('', [position('BTC', '1')])]);
  const bought = { tid: 1, oid: 2, coin: '@107', side: 'B', px: '1', sz: '500', startPosition: '0', closedPnl: '0', fee: '0', time: 1 };
  exchange.last.say('userFills', { user: ADDRESS, isSnapshot: true, fills: [bought] });
  expect(last().terms.dollars).toBe(amount('1950'));
  exchange.account.spotClearinghouseState = { balances: [{ coin: 'USDC', total: '1500' }] };
  exchange.last.say('userFills', { user: ADDRESS, fills: [bought] });
  expect(seen.at(-1)).toBe('changed');
  await settle();
  exchange.last.say('openOrders', { user: ADDRESS, orders: [] });
  await settle();
  expect(last().terms.dollars).toBe(amount('1450'));
});

it('it waits as long as the exchange asks for, and lets one question go ahead', async () => {
  let refusals = 1;
  exchange.answers = ({ type }) => {
    if (refusals-- > 0) throw new Error('429 too many requests');
    return exchange.account[type];
  };
  follow();
  await open([place('', [])]);
  const before = exchange.asked.length;
  await settle(9_000);
  expect(exchange.asked).toHaveLength(before);
  await settle(2_000);
  expect(exchange.asked.length).toBeGreaterThan(before);
  expect(last().terms.role).toBe('person');
});

it('it never asks for more than a thousand of the 1,200 a minute, and leaves room for what somebody waits for', async () => {
  exchange.answers = () => undefined;
  exchange.last.onopen?.();
  const day = 86_400_000;
  // Each costs 32: 20, and 1 for each 60 of its 720 candles.
  const many = Array.from({ length: 40 }, () =>
    reader.candles({ coin: 'BTC', length: '1h', fromMs: 0, toMs: 30 * day - 1, later: true }).catch(() => null),
  );
  await settle();
  const now = Math.floor(600 / 32);
  expect(exchange.asked).toHaveLength(now);
  void many;
  void reader.book('BTC').catch(() => null);
  await settle();
  expect(exchange.asked).toHaveLength(now + 1);
  expect(exchange.asked.at(-1)?.type).toBe('l2Book');
});

it('a market says how its margin grows and what a trade costs; without a price it is left out of the prices', async () => {
  const kindsAnswer: Json = [
    ['xyz:TSLA', { category: 'stocks' }],
    ['km:EUR', { category: 'FX' }],
    ['xyz:NEW', { category: 'weather' }],
  ];
  const marketsAnswer: Json = [
    {
      universe: [
        { name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 56 },
        { name: 'NEW', szDecimals: 0, maxLeverage: 3, marginTableId: 3, deployerFeeScale: '1.0' },
        { name: 'YOUNG', szDecimals: 0, maxLeverage: 3, marginTableId: 3, deployerFeeScale: '0.5', growthMode: 'enabled' },
      ],
      marginTables: [
        [
          56,
          {
            marginTiers: [
              { lowerBound: '0.0', maxLeverage: 40 },
              { lowerBound: '150000000.0', maxLeverage: 20 },
            ],
          },
        ],
      ],
      collateralToken: 268,
    },
    [
      { markPx: '50000', oraclePx: '50001', funding: '0.0000125', prevDayPx: '49000' },
      { markPx: null, oraclePx: null, funding: '0' },
      { markPx: '2', oraclePx: '2', funding: '0', prevDayPx: '0.0' },
    ],
  ];
  exchange.answers = ({ type }) => (type === 'perpConciseAnnotations' ? kindsAnswer : marketsAnswer);
  exchange.last.onopen?.();
  const asked = Promise.all([reader.markets('cash'), reader.kinds()]);
  await settle();
  const [{ markets, prices, money }, kinds] = await asked;
  expect(
    markets.map((market) => [market.coin, market.steps.map(({ from, maxLeverage }) => [from, maxLeverage]), market.takerRate]),
  ).toEqual([
    [
      'BTC',
      [
        [0n, 40],
        [amount('150000000'), 20],
      ],
      amount('0.00045'),
    ],
    ['NEW', [[0n, 3]], amount('0.0009')],
    ['YOUNG', [[0n, 3]], amount('0.0000675')],
  ]);
  expect(prices.map(({ coin, mark, dayBefore }) => [coin, mark, dayBefore])).toEqual([
    ['BTC', amount('50000'), amount('49000')],
    ['YOUNG', amount('2'), null],
  ]);
  expect(money).toBe('USDT');
  expect([...kinds]).toEqual([
    ['xyz:TSLA', 'stock'],
    ['km:EUR', 'currency'],
  ]);
});

it('an unreadable price moves nothing', async () => {
  exchange.last.onopen?.();
  const heard: string[] = [];
  reader.followPrice('BTC', ({ mark }) => heard.push(String(mark)));
  exchange.last.say('activeAssetCtx', { coin: 'ETH', ctx: { markPx: '1', oraclePx: '1', funding: '0' } });
  exchange.last.say('activeAssetCtx', { coin: 'BTC', ctx: { markPx: 'NaN', oraclePx: '1', funding: '0' } });
  exchange.last.say('activeAssetCtx', { coin: 'BTC', ctx: { markPx: '7', oraclePx: '7', funding: '0' } });
  expect(heard).toEqual([String(amount('7'))]);
});

it('whoever stops following hears nothing more', async () => {
  const stop = follow();
  await open([place('', [])]);
  const before = seen.length;
  stop();
  exchange.last.show([place('', [position('BTC', '1')])]);
  exchange.last.close();
  await settle(60 * 60_000);
  expect(seen).toHaveLength(before);
});

it('dollars that all positions share are read again every half minute, because a withdrawal shows nowhere else', async () => {
  follow();
  exchange.account['userAbstraction'] = 'unifiedAccount';
  await open([place('', [position('BTC', '1')])]);
  const { dollars } = last().terms;
  const { dollarsAtMs } = last();
  exchange.account['spotClearinghouseState'] = { balances: [{ coin: 'USDC', total: '700' }] };
  await settle(31_000);
  expect(last().terms.dollars).not.toBe(dollars);
  expect(last().dollarsAtMs! - dollarsAtMs!).toBeGreaterThan(20_000);
});
