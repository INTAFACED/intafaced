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

// Catches: unarmed TP/SL exits attached to an unfilled entry leaking out of `ordersOf` as live stops in "Can I walk away?"; types, wire-json checks and existing order tests miss it because the exchange repeats those exits at top level with identical stop fields and only the entry's `children` marks them as waiting.
it('omits waiting exits nested under a resting entry’s children while keeping the entry and live stops', async () => {
  follow();
  const grandchild = order({ oid: 12, sz: '1', isPositionTpsl: false, orderType: 'Take Profit Market', children: [] });
  const waitingStop = order({ oid: 11, sz: '1', isPositionTpsl: false, children: [grandchild] });
  const entry = order({
    oid: 10,
    side: 'B',
    sz: '1',
    isTrigger: false,
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: 'Limit',
    children: [waitingStop, order({ oid: 10, sz: '1', isPositionTpsl: false })],
  });
  const liveStop = order({ oid: 13, sz: '1', isPositionTpsl: false, children: [] });
  const liveTarget = order({ oid: 14, sz: '1', isPositionTpsl: false, orderType: 'Take Profit Market', children: [liveStop] });
  await open([place('', [position('BTC', '1')])], {
    orders: [waitingStop, grandchild, entry, liveStop, liveTarget],
  });
  expect(last().orders.map(({ id, kind }) => [id, kind])).toEqual([
    ['10', 'limit'],
    ['13', 'stop'],
    ['14', 'target'],
  ]);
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
