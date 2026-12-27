// @vitest-environment happy-dom
/**
 * Two laws over every screen at once. One account is given as our services answer it, the whole real engine reads it, and every page of the desk, the glass
 * and the phone draws it. Every figure is made up: TEST.
 */
import { act, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { MarketId, Plug } from './plug';
import type { Moment } from './ui/sheet/moment';

const w = vi.hoisted(() => {
  vi.useFakeTimers({
    now: Date.parse('2026-12-16T12:34:00.000Z'),
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
      'performance',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  });
  type State = 'read' | 'loading' | 'failed';
  const stores = new Map<string, { of: string; told: Set<() => void>; now: unknown }>();
  const answers: { of: string; key: RegExp; value: unknown; bare?: true }[] = [];
  const missing = new Map<string, State>();
  const unanswered = new Set<string>();
  const NO = { ok: false, reason: 'unreachable', message: 'TEST couldn’t be read.' };
  /** One read under one key. Each state is one object for as long as it stands, as in the real one. */
  const at = (key: string, polled = false) => {
    let one = stores.get(key);
    if (!one) stores.set(key, (one = { of: answers.find((it) => it.key.test(key))?.of ?? '', told: new Set(), now: null }));
    const mine = one;
    const make = () => {
      const found = answers.find((it) => it.key.test(key));
      if (!found) unanswered.add(key);
      const how = found ? (missing.get(found.of) ?? missing.get('*') ?? 'read') : 'loading';
      const asOf = new Date(Date.now()).toISOString();
      if (polled)
        return how === 'read'
          ? { value: found!.value, at: Date.now() }
          : how === 'failed'
            ? { missing: 'unread', why: 'TEST couldn’t be read.' }
            : { missing: 'loading' };
      if (how === 'read')
        return {
          data: found!.bare ? found!.value : { value: found!.value, asOf, slippageCapBps: { known: true, value: '50' } },
          failure: null,
        };
      return { data: null, failure: how === 'failed' ? NO : null };
    };
    return {
      snapshot: () => (mine.now ??= make()),
      watch: (tell: () => void) => (mine.told.add(tell), () => void mine.told.delete(tell)),
    };
  };
  return {
    answers,
    unanswered,
    async ask(key: string) {
      const found = answers.find((it) => it.key.test(key));
      if (!found) unanswered.add(key);
      if (!found || (missing.get(found.of) ?? missing.get('*') ?? 'read') !== 'read') return NO;
      return {
        ok: true,
        data: { value: found.value, asOf: new Date(Date.now()).toISOString(), slippageCapBps: { known: true, value: '50' } },
      };
    },
    at,
    /** What can't be read from now on, and how. Whatever isn't named is read. */
    lose(now: Readonly<Record<string, State>>) {
      const was = new Map(missing);
      missing.clear();
      for (const [of, how] of Object.entries(now)) missing.set(of, how);
      const of = (it: string, all: Map<string, State>) => all.get(it) ?? all.get('*') ?? 'read';
      for (const one of stores.values())
        if (of(one.of, was) !== of(one.of, missing)) {
          one.now = null;
          for (const tell of [...one.told]) tell();
        }
    },
  };
});

vi.mock('../features/session/page-session', () => {
  const now = { session: { userId: 'ann', accessToken: 'TEST' }, restoring: false, restoreFailed: false };
  const pageSession = { getState: () => now, subscribe: () => () => undefined, commit: () => undefined, retryRestore: () => undefined };
  return { pageSession, changedHands: () => false, signOut: () => undefined };
});
vi.mock('../features/trade/venue/venue-reads', async (real) => ({
  ...(await real<object>()),
  venueRead: (key: string) => ({ subscribe: w.at(key).watch, getSnapshot: w.at(key).snapshot }),
}));
vi.mock('./live/services', async (real) => ({
  ...(await real<object>()),
  polled: (_: unknown, why: string) => ({ read: w.at(why, true).snapshot, watch: w.at(why, true).watch }),
}));
/** What the forms ask the exchange themselves, answered from the same account. */
vi.mock('../features/trade/venue-api', async (real) => {
  const as = (key: string) => async () => w.ask(key);
  return {
    ...(await real<object>()),
    venueApi: () => ({
      candles: as('ask:candles'),
      markets: as('venue-markets'),
      bestPrices: (symbol: string) => w.ask(`best:${symbol}`),
      book: (symbol: string) => w.ask(`venue-book:${symbol}`),
      positions: as('ask:positions'),
      openOrders: as('ask:orders'),
      accountSummary: as('ask:summary'),
      balances: as('ask:balances'),
      accountMode: as('ask:mode'),
      leverage: (_: string, symbol: string) => w.ask(`ask:leverage:${symbol}`),
      feeTier: as('ask:fees'),
      entryExits: async () => ({ ok: true, data: { exits: [] } }),
      protectionAgent: async () => ({ ok: true, data: { approved: true } }),
      builderFeeApproval: as('ask:fee'),
      isolatedMargin: (_: string, { symbol }: { symbol: string }) => w.ask(`ask:margin:${symbol}`),
      fills: as('ask:fills'),
      fundingPayments: as('ask:funding'),
      preview: async () => ({ ok: true, data: { value: {}, asOf: new Date(Date.now()).toISOString() } }),
      status: as('ask:status'),
    }),
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ---------------------------------------------------------------- the account

const ME = `0x${'a1'.repeat(20)}`;
const MINUTE = 60_000,
  DAY = 1440;
const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();
const yes = <T,>(value: T) => ({ known: true as const, value });
const NOT = { known: false } as const;

interface Listed {
  readonly symbol: string;
  readonly mark: string;
  readonly tick: string;
  readonly lot: string;
  readonly most: number;
  /** A day ago, the highest and the lowest since, and what was traded in dollars. */
  readonly day: readonly [string, string, string, string];
}
const LISTED: readonly Listed[] = [
  { symbol: 'BTC-PERP', mark: '50250', tick: '1', lot: '0.00001', most: 40, day: ['49010', '50990', '48620', '913000000'] },
  { symbol: 'SOL-PERP', mark: '151.3', tick: '0.01', lot: '0.01', most: 20, day: ['156.1', '158.4', '149.9', '87400000'] },
  { symbol: 'ETH-PERP', mark: '3127.4', tick: '0.1', lot: '0.0001', most: 25, day: ['3066.1', '3161.2', '3021.9', '455000000'] },
  { symbol: 'SOL-USDC', mark: '151.2', tick: '0.01', lot: '0.001', most: 1, day: ['155.8', '158.3', '149.8', '6400000'] },
];
const isPerp = ({ symbol }: Listed): boolean => symbol.endsWith('-PERP');
const near = ({ mark, tick }: Listed, steps: number): string => String(+(Number(mark) + steps * Number(tick)).toFixed(4));
const funding = ({ symbol }: Listed) => ({
  rate: symbol === 'SOL-PERP' ? '-0.000021' : '0.000017',
  intervalSeconds: 3600,
  nextFundingAt: ago(-26),
});
const states = {
  venueId: 'v',
  asOf: ago(0),
  value: {
    venue: { id: 'v', displayName: 'Hyperliquid' },
    test: true,
    label: 'TEST',
    markets: LISTED.map((m) => ({
      symbol: m.symbol,
      kind: isPerp(m) ? 'perpetual' : 'spot',
      baseAsset: m.symbol.split('-')[0]!,
      quoteAsset: 'USDC',
      tickSize: m.tick,
      priceSignificantFigures: 5,
      lotSize: m.lot,
      status: 'trading',
      session: NOT,
      listing: { opensAt: ago(500 * DAY), delistsAt: null, routing: 'show', open: true, delisted: false },
      assetClass: 'crypto',
      maxLeverage: String(m.most),
      funding: isPerp(m) ? funding(m) : null,
      openInterest: isPerp(m) ? '771000000' : null,
    })),
  },
};
const tickers = {
  venueId: 'v',
  asOf: ago(0),
  test: true,
  value: Object.fromEntries(
    LISTED.map((m) => [
      m.symbol,
      {
        symbol: m.symbol,
        last: m.mark,
        lastAt: ago(0),
        high: m.day[1],
        low: m.day[2],
        baseVolume: '1000',
        quoteVolume: m.day[3],
        bid: near(m, -1),
        ask: near(m, 1),
        spread: String(2 * Number(m.tick)),
        mark: m.mark,
        index: m.mark,
        open: m.day[0],
        change: null,
        changePct: null,
      },
    ]),
  ),
};
const listing = LISTED.map((m) => ({
  symbol: m.symbol,
  kind: isPerp(m) ? 'perpetual' : 'spot',
  baseAsset: m.symbol.split('-')[0]!,
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market', 'stop_loss', 'take_profit'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: isPerp(m) ? ['cross', 'isolated'] : [],
  maxLeverageBps: isPerp(m) ? m.most * 10_000 : null,
  tickSize: m.tick,
  priceSignificantFigures: 5,
  lotSize: m.lot,
  minOrderNotional: '10',
  makerFeeBps: yes('1.5'),
  takerFeeBps: yes('4.5'),
  triggerSources: ['mark'],
  listedBy: yes({ kind: 'venue', name: 'Hyperliquid' }),
  oracleRule: NOT,
  markRule: NOT,
  tradingHours: NOT,
  feed: NOT,
  session: NOT,
  contractSize: NOT,
  mark: yes(m.mark),
  index: yes(m.mark),
  openInterest: isPerp(m) ? yes({ size: '15000', capSize: null }) : NOT,
  funding: isPerp(m) ? yes(funding(m)) : NOT,
  marginTiers: isPerp(m) ? yes([{ fromNotional: '0', maxLeverageBps: m.most * 10_000, maintenanceRate: String(1 / m.most / 2) }]) : NOT,
  maintenanceMarginRate: isPerp(m) ? yes(String(1 / m.most / 2)) : NOT,
  status: 'trading',
  listing: { routing: 'show' },
}));

const order = (id: string, symbol: string, side: string, type: string, price: string, amount: string, more: object = {}) => ({
  venueOrderId: id,
  venueClientOrderId: null,
  symbol,
  side,
  type,
  timeInForce: 'GTC',
  price,
  amount,
  filled: '0',
  remaining: amount,
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: false,
  trigger: null,
  ...more,
});
const exit = (id: string, role: string, price: string) => {
  const trigger = { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null };
  return order(id, 'BTC-PERP', 'sell', 'market', price, '0.17', { reduceOnly: true, trigger });
};
const line = (...of: [days: number, value: string][]) => yes(of.map(([days, value]) => ({ at: ago(days * DAY), value })));
const history = {
  asset: 'USDC',
  pnl: line([40, '0'], [30.05, '55'], [7.02, '101'], [5, '191'], [3, '361'], [1.01, '431'], [0.4, '496'], [0, '532.27']),
  accountValue: line(
    [40, '9936.1'],
    [30.05, '9991.1'],
    [7.02, '10037.1'],
    [5, '10127.1'],
    [3, '13111.5'],
    [1.01, '12305.9'],
    [0.4, '12370.9'],
    [0, '12345.67'],
  ),
};
type Fill = [
  id: string,
  symbol: string,
  side: string,
  price: string,
  amount: string,
  minutes: number,
  pnl: string | null,
  before: string,
  fee: string,
];
const fills = (
  [
    ['f1', 'SOL-PERP', 'sell', '149.2', '23', 300, null, '0', '1.54'],
    ['f2', 'BTC-PERP', 'buy', '48700', '0.17', 900, null, '0', '3.73'],
    ['f3', 'ETH-PERP', 'sell', '3190.5', '1.4', 1500, '87.92', '1.4', '2.01'],
    ['f4', 'ETH-PERP', 'buy', '3127.7', '1.4', 2100, null, '0', '1.97'],
    ['f5', 'BTC-PERP', 'buy', '47010', '0.11', 3300, '-61.6', '-0.11', '2.33'],
    ['f7', 'SOL-USDC', 'buy', '140', '6.25', 3600, null, '0', '0.6'],
    ['f6', 'BTC-PERP', 'sell', '46450', '0.11', 4000, null, '0', '2.29'],
  ] satisfies Fill[]
).map(([fillId, symbol, side, price, amount, minutes, realisedPnl, positionBefore, venueFee]) => ({
  fillId,
  venueClientOrderId: null,
  symbol,
  side,
  price,
  amount,
  role: 'taker',
  venueFee,
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl,
  filledAt: ago(minutes),
  positionBefore,
}));
const paid = (
  [
    ['BTC-PERP', 'long', '0.17', '-0.14', 34],
    ['BTC-PERP', 'long', '0.17', '-0.15', 94],
    ['SOL-PERP', 'short', '23', '-0.07', 34],
    ['BTC-PERP', 'long', '0.17', '-0.16', 814],
  ] as const
).map(([symbol, side, size, amount, minutes], i) => ({
  paymentId: `p${i}`,
  symbol,
  side,
  size,
  markPrice: null,
  rate: '0.000017',
  amount,
  asset: 'USDC',
  periodAt: ago(minutes),
}));
/** The past of a market: it swings around a slow rise to the price of now. */
const past = (now: string, count: number): string[] =>
  Array.from({ length: count }, (_, i) =>
    String(+(Number(now) * (0.82 + (0.18 * (i + 1)) / count + 0.011 * ((i * 7) % 5) - 0.011 * (((count - 1) * 7) % 5))).toFixed(3)),
  );
const STEP: Record<string, number> = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240, '1d': DAY, '1w': 7 * DAY };
const pastOf = (symbol: string, step: string) => {
  const close = past(LISTED.find((m) => m.symbol === symbol)!.mark, 90),
    each = STEP[step]! * MINUTE,
    from = Math.floor(Date.now() / each) * each - 89 * each;
  return {
    from: new Date(from).toISOString(),
    at: close.map((_, i) => i).join(' '),
    open: close.join(' '),
    high: close.join(' '),
    low: close.join(' '),
    close: close.join(' '),
  };
};
const candles = (symbol: string, step: string) => {
  const { from, close } = pastOf(symbol, step);
  return close.split(' ').map((price, i) => ({
    openAt: new Date(Date.parse(from) + i * STEP[step]! * MINUTE).toISOString(),
    openPrice: price,
    highPrice: price,
    lowPrice: price,
    closePrice: price,
    baseVolume: '12',
  }));
};

const say = (of: string, key: RegExp | string | readonly string[], value: unknown, bare?: true): void => {
  const one = (it: string) => it.replace(/[.?$()|[\]+]/g, '\\$&');
  w.answers.push({
    of,
    key: key instanceof RegExp ? key : new RegExp(`^(${[key].flat().map(one).join('|')})$`),
    value,
    ...(bare ? { bare } : {}),
  });
};
const VENUE = { id: 'v', displayName: 'Hyperliquid', proofLevel: 'simulator' };
const UP = {
  enabled: true,
  available: true,
  venue: VENUE,
  test: true,
  label: 'TEST',
  chainId: 84532,
  deposit: { chainId: 84532, token: `0x${'dd'.repeat(20)}`, tokenDecimals: 6, address: `0x${'ee'.repeat(20)}`, asset: 'USDC' },
  builder: null,
  exitsWithEntry: true,
  closeSlippageBps: 100,
  entersOnTrigger: true,
  movesTriggersInPlace: true,
  amendsInPlace: true,
  ordersPerAction: 40,
  withdrawalChainId: 84532,
};
say('markets', 'The list of markets could not be read.', states);
say('prices', 'The prices could not be read.', tickers);
say(
  'days',
  'The past prices could not be read.',
  Object.fromEntries(
    LISTED.map((m) => [
      m.symbol,
      {
        firstDay: new Date(Math.floor(Date.now() / 86_400_000 - 89) * 86_400_000).toISOString(),
        close: past(m.mark, 89),
        since: ago(500 * DAY),
        top: { at: ago(200 * DAY), price: String(+(Number(m.mark) * 1.4).toFixed(2)) },
        weekAgo: { at: ago(7 * DAY), price: String(+(Number(m.mark) * 0.94).toFixed(2)) },
      },
    ]),
  ),
);
const HALF = 30 * MINUTE;
/** The last day of a market by half hours: it goes from the price of a day ago to that of now in a straight line. */
const dayLine = ({ mark, day }: Listed) => {
  const last = Math.floor(Date.now() / HALF) * HALF,
    at = (i: number) => String(+(Number(day[0]) + ((Number(mark) - Number(day[0])) * i) / 49).toFixed(4)),
    each = <T,>(of: (i: number) => T) => Array.from({ length: 49 }, (_, i) => of(i));
  const close = each((i) => at(i + 1));
  return {
    openAt: each((i) => new Date(last - (48 - i) * HALF).toISOString()),
    open: each(at),
    close,
    high: close,
    low: each(at),
    volume: each(() => '1'),
    readAt: ago(0),
  };
};
say('days', 'The prices of the last day could not be read.', {
  kept: true,
  asOf: Date.now(),
  lines: Object.fromEntries(LISTED.map((m) => [m.symbol, dayLine(m)])),
});
say('markets', 'venue-markets', listing);
say('wallet', 'next-made-wallet:ann', {
  wallet: { address: ME, provider: 'turnkey', createdAt: ago(300 * DAY), test: false, holdsKey: false },
  provider: { id: 'turnkey', test: false, displayName: 'TEST', capabilities: { export: true, recovery: true } },
  backedUpAt: null,
});
say('exchange', ['next-venue-status:ann', 'ask:status'], UP);
say('exchange', 'next-money-venue:ann', UP);
say('me', 'next-me:ann', { kind: 'ok', userId: 'ann', handle: 'TESTANN', email: 'test@example.test', emailVerified: true });
say('account', [`perps-account-summary:${ME}`, 'ask:summary'], {
  hasPlacedOrder: true,
  asset: 'USDC',
  equity: '12345.67',
  free: '7011.11',
  usedMargin: '2222.22',
  maintenanceMargin: '193.77',
  marginRatio: yes('0.0157'),
  withdrawable: '6543.21',
  whole: yes('12345.67'),
  crossAvailable: yes('7011.11'),
  cross: {
    state: 'healthy',
    equity: '12345.67',
    maintenanceMargin: '106.78',
    marginRatio: yes('0.0087'),
    liquidationEquity: '106.78',
    rule: 'TEST',
  },
  marginMode: 'cross',
});
say(
  'account',
  [`b:${ME}`, 'ask:balances'],
  [
    { asset: 'USDC', free: '7011.11', locked: '5334.56', total: '12345.67' },
    { asset: 'SOL', free: '6.25', locked: '0', total: '6.25' },
  ],
);
say(
  'positions',
  [`p:${ME}:true`, 'ask:positions'],
  [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.17',
      entryPrice: '48700',
      markPrice: '50250',
      value: '8542.5',
      unrealisedPnl: '263.5',
      marginMode: 'cross',
      margin: '1708.5',
      leverageBps: 50_000,
      liquidationPrice: yes('19344.27'),
      maintenanceMargin: yes('106.78'),
    },
    {
      symbol: 'SOL-PERP',
      side: 'short',
      size: '23',
      entryPrice: '149.2',
      markPrice: '151.3',
      value: '3479.9',
      unrealisedPnl: '-48.3',
      marginMode: 'isolated',
      margin: '513.72',
      leverageBps: 70_000,
      liquidationPrice: yes('167.86'),
      maintenanceMargin: yes('86.99'),
    },
  ],
);
say(
  'orders',
  [`o:${ME}`, 'ask:orders'],
  [
    exit('o-stop', 'stop_loss', '47100'),
    exit('o-target', 'take_profit', '55500'),
    order('o-lim', 'ETH-PERP', 'buy', 'limit', '2911.6', '0.83'),
  ],
);
for (const range of ['day', 'week', 'month', 'all']) say('worth', `perps-account-history:${ME}:${range}`, { range, ...history });
say('trades', [`f:${ME}:origins`, 'ask:fills'], fills);
say('trades', `next-fills-all:${ME}`, fills);
say('funding', [`next-funding:${ME}`, 'ask:funding'], paid);
say('funding', `next-funding-all:${ME}`, paid);
say('trades', `next-placed:${ME}`, []);
for (const list of ['own-moves', 'departures', 'deposits']) say('moves', `next-${list}:${ME}`, []);
say('moves', `next-arrivals:${ME}`, [{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '2814.4', arrivedAt: ago(4 * DAY) }]);
say('moves', `next-withdrawals:${ME}`, [
  { nonce: '7', asset: 'USDC', amount: '61.5', destination: ME, askedAt: ago(9), status: 'pending', fee: NOT, networkFee: yes('1') },
]);
say('vaults', `next-vaults:${ME}`, [{ asset: 'USDC', amount: '404.04' }]);
say('coin stops', `next-coin-stops:${ME}`, [
  {
    id: 'cs',
    kind: 'stop_market',
    symbol: 'SOL-USDC',
    side: 'sell',
    quantity: '6.25',
    status: 'armed',
    triggerPrice: '133.7',
    failure: null,
    cancelReason: null,
    createdAt: ago(700),
  },
]);
say('rules', `risk-mode:${ME}`, { mode: 'standard' });
say('rules', `next-protections:${ME}`, []);
for (const [symbol, leverageBps, marginMode] of [
  ['BTC-PERP', 50_000, 'cross'],
  ['SOL-PERP', 70_000, 'isolated'],
  ['ETH-PERP', 80_000, 'cross'],
] as const)
  say('rules', [`next-market-setting:${ME}:${symbol}`, `ask:leverage:${symbol}`], { symbol, leverageBps, marginMode });
say('rules', 'next-level:ann', true);
say('fees', 'ask:fees', { account: null, schedule: { tiers: [], volumeAsset: 'USDC', volumeDays: 14 } });
say('rules', 'ask:mode', { mode: 'unified', spot: null, perps: null });
say('positions', 'ask:margin:SOL-PERP', {
  symbol: 'SOL-PERP',
  side: 'short',
  size: '23',
  margin: '513.72',
  minimumMargin: '497.13',
  removable: '16.59',
  free: '7011.11',
  asset: 'USDC',
  liquidationPrice: yes('167.86'),
  rule: 'TEST',
});
say('rules', `next-withdrawal-terms:${ME}:USDC`, {
  asset: 'USDC',
  fee: yes('1'),
  networkFee: yes('0'),
  arrivalSeconds: 240,
  minAmount: yes('2'),
});
say('fees', [`next-builder-fee:${ME}`, 'ask:fee'], '0');
say('fees', `next-fee-tier:${ME}`, { account: null, schedule: { tiers: [], volumeAsset: 'USDC', volumeDays: 14 } });
say('rules', `next-journal:${ME}`, []);
say('spending', 'next-money-spaces:ann', null);
say('rules', 'next-money-pools:ann', null);
say('moves', /^next-passage:/, { network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows: [], costs: [] });
say('coins', /^next-wallet:/, {
  ok: true,
  unread: [],
  rows: [
    { symbol: 'USDC', token: UP.deposit.token, amount: '717.17' },
    { symbol: 'ETH', token: null, amount: '0.0321' },
  ],
});
say('months', /^next-months:/, { opening: null, months: [] });
say('lists', 'next-lists:ann', { version: 1, value: null }, true);
say('lists', 'next-names:ann', { version: 1, value: null }, true);
say('bills', 'next-safe-money:ann', { version: 1, value: null }, true);
const watched = (id: string, symbol: string, direction: string, targetPrice: string, wait: object | null) => ({
  id,
  userId: 'ann',
  marketId: symbol,
  market: { kind: 'venue', symbol },
  kind: 'price',
  direction,
  targetPrice,
  status: 'active',
  firedAt: null,
  createdAt: ago(200),
  updatedAt: ago(200),
  checkedAt: ago(0),
  expiresAt: ago(-4000),
  ...(wait ? { wait: { owner: ME, venue: 'v', fired: null, ...wait } } : {}),
});
say(
  'alerts',
  'next-watched:ann',
  {
    items: [
      watched('a1', 'ETH-PERP', 'above', '3400', null),
      watched('w1', 'BTC-PERP', 'below', '46500', {
        sentence: 'if btc closes the hour below 46500, close half',
        frame: '1h',
        plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
        held: '0.17',
      }),
    ],
    evaluation: { markSource: 'live', refreshedAt: null },
  },
  true,
);
say('alerts', 'next-alert-quota:ann', { max: 50, used: 0, limits: null }, true);
say('alerts', 'next-inbox:ann', { items: [], cursor: null, unread: 0 }, true);
say('rules', 'next-coin-pairs:ann', {
  venueId: 'v',
  test: true,
  paused: false,
  assets: ['SOL', 'USDC'],
  restricted: [],
  cash: [],
  cashReason: null,
  pairs: [
    { symbol: 'SOL-USDC', base: 'SOL', quote: 'USDC', maxPerConvert: null, minOrderNotional: '10', lotSize: '0.001', tickSize: '0.01' },
  ],
});
const NO_RULE = { venue: { id: 'v', name: 'Hyperliquid', test: true }, owner: ME, asset: 'USDC', active: null, pending: null };
say('rules', /^next-day-(limit|loss|loss-slow):/, {
  ...NO_RULE,
  active: { limit: '500', mode: 'blocking' },
  today: { loss: '118.4', since: ago(754), asOf: ago(0), resetsAt: ago(-686), reached: false, reachedAt: null },
});
say('rules', /^next-pause:/, { ...NO_RULE, cooling: null, held: null });
say('rules', /^next-trade-count:/, { ...NO_RULE, countsFrom: null, counted: null });
say('deal', /^next-own-actions:/, { venueId: 'v', actions: [], more: false, asOf: ago(0) });
for (const m of LISTED) {
  say('book', `venue-book:${m.symbol}`, {
    symbol: m.symbol,
    bids: [1, 2, 3, 4].map((n) => ({ price: near(m, -n), amount: String(n * 40) })),
    asks: [1, 2, 3, 4].map((n) => ({ price: near(m, n), amount: String(n * 30) })),
  });
  say('book', `best:${m.symbol}`, { symbol: m.symbol, bid: near(m, -1), ask: near(m, 1) });
  say('book', `venue-tape:${m.symbol}`, [
    { tradeId: 't1', symbol: m.symbol, price: m.mark, amount: '0.37', takerSide: 'buy', tradedAt: ago(1) },
  ]);
  for (const step of Object.keys(STEP)) {
    say('past', `venue-candles:${m.symbol}:${step}`, candles(m.symbol, step));
    say('past', `next-past:${m.symbol} ${step}`, pastOf(m.symbol, step));
  }
}

// ---------------------------------------------------------------- the screens

const nothing = (): undefined => undefined;
type View = readonly [name: string, draw: () => JSX.Element];
async function screens(plug: Plug) {
  const [
    { HouseIs, useAsset },
    { Stage },
    { PageOf },
    { Times },
    { default: Glass },
    { default: Phone },
    { SheetIs },
    phone,
    { MoneyRoom },
    { ActivityRoom },
    { MarketsRoom },
    core,
    desk,
    { Bench },
    { TicketLink },
    { MovingStop },
    { GlassHome },
    { PhoneHome },
    there,
  ] = await Promise.all([
    import('./ui/columns/kit'),
    import('./ui/glass/stage'),
    import('./ui/columns/pages'),
    import('./ui/columns/times'),
    import('./ui/glass'),
    import('./ui/phone'),
    import('./ui/phone/sheet'),
    import('./ui/phone/rooms'),
    import('./ui/glass/money'),
    import('./ui/glass/activity'),
    import('./ui/glass/markets'),
    import('./ui/desk/core'),
    import('./ui/desk/parts/Views'),
    import('./ui/desk/boxes/Boxes'),
    import('./ui/desk/Link'),
    import('./ui/desk/parts/StopKeys'),
    import('./ui/glass/home'),
    import('./ui/phone/home'),
    import('./ui/phone/there'),
  ]);
  const pages = [
    { k: 'worth' },
    { k: 'trades' },
    { k: 'place', where: 'trading' },
    { k: 'place', where: 'wallet' },
    { k: 'next' },
    { k: 'away' },
    { k: 'coin', id: 'BTC' },
    { k: 'coin', id: 'SOL' },
    { k: 'coin', id: 'ETH' },
    { k: 'order', id: 'o-lim' },
    { k: 'line', id: 'f3' },
    { k: 'move', id: 'x' },
    { k: 'swap', id: 'SOL', way: 'sell', amount: '2' },
    { k: 'swap', id: 'SOL', way: 'buy', amount: '100' },
    { k: 'trade', id: 'ETH', market: 'ETH-PERP', side: 'long', amount: '500' },
    { k: 'exit', id: 'SOL', market: 'SOL-PERP', what: 'stop', at: '158' },
    { k: 'exit', id: 'BTC', market: 'BTC-PERP', what: 'target', at: '56000' },
    { k: 'margin', id: 'SOL', market: 'SOL-PERP', way: 'add', amount: '50' },
    { k: 'alert', id: 'BTC', market: 'BTC-PERP', at: '52000' },
    { k: 'share', market: 'BTC-PERP' },
    { k: 'deal', market: 'BTC-PERP', id: null },
    { k: 'deal', market: 'ETH-PERP', id: 'ETH-PERP:f4' },
    { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'short', amount: '900', lever: 5, stop: '51200', target: '48000' },
    { k: 'trade', id: 'SOL', market: 'SOL-PERP', side: 'short', risk: '40', at: '153', stop: '157' },
    { k: 'swap', id: 'ETH', way: 'sell', amount: '0.01' },
    { k: 'swap', id: 'SOL', way: 'sell', amount: '3', at: '160' },
    { k: 'exit', id: 'BTC', market: 'BTC-PERP', what: 'stop', at: '49500' },
    { k: 'exit', id: 'SOL', market: 'SOL-USDC', what: 'stop', at: '140' },
    { k: 'exit', id: 'SOL', market: 'SOL-USDC', what: 'target', at: '170' },
    { k: 'margin', id: 'SOL', market: 'SOL-PERP', way: 'take', amount: '10' },
    { k: 'line', id: 'f1' },
    { k: 'line', id: 'f7' },
    { k: 'line', id: 'f5' },
    { k: 'send', to: `0x${'b2'.repeat(20)}`, name: 'TEST Bo', amount: '100' },
    { k: 'send', to: `0x${'b2'.repeat(20)}`, name: 'TEST Bo', asset: 'ETH', amount: '0.01' },
    { k: 'shift', from: 'wallet', to: 'trading', amount: '100' },
    { k: 'deal', market: 'SOL-PERP', id: null },
    { k: 'deal', market: 'BTC-PERP', id: 'BTC-PERP:f6' },
    { k: 'told', words: 'TEST words', good: true },
    { k: 'account' },
    { k: 'add' },
    { k: 'people' },
    { k: 'shift', from: 'trading', to: 'wallet', amount: '100' },
  ] as Parameters<typeof PageOf>[0]['page'][];
  const times = new Times(plug);
  const house = {
    plug,
    times,
    open: nothing,
    desk: nothing,
    home: nothing,
    finds: { use: () => ({}), pick: nothing, say: nothing },
  } as never;
  const shell = {
    page: 'desk',
    market: 'BTC-PERP',
    limit: null,
    accepted: null,
    instruction: null,
    connected: true,
    workspace: 'Trading',
    settings: { volume: true, rail: true, levels: true },
    tell: nothing,
    go: nothing,
    popup: nothing,
    review: nothing,
    layout: nothing,
    setSettings: nothing,
    at: nothing,
    prepare: nothing,
  } as never;
  const room = { trail: [], back: nothing, shut: nothing };
  const inHouse = (inside: ReactNode) => <HouseIs.Provider value={house}>{inside}</HouseIs.Provider>;
  const onDesk = (inside: ReactNode) => (
    <core.Engine.Provider value={plug}>
      <core.Shell.Provider value={shell}>
        <Bench>
          <TicketLink>
            <MovingStop>{inside}</MovingStop>
          </TicketLink>
        </Bench>
      </core.Shell.Provider>
    </core.Engine.Provider>
  );
  const box = { w: 900, h: 600, chosen: {}, choose: nothing, show: nothing } as never as {
    w: number;
    h: number;
    chosen: object;
    choose(): void;
    show(): void;
  };
  const nameOf = (page: { k: string }) => Object.values(page).join(' ');
  const [holding, waits, snapshot, saidWas, price, answer, shared, take] = await Promise.all([
    import('./ui/desk/after/Holding'),
    import('./ui/desk/waits'),
    import('./ui/desk/parts/Snapshot'),
    import('./ui/desk/after/SaidWas'),
    import('./ui/desk/parts/PriceStudy'),
    import('./ui/desk/Answer'),
    import('./ui/desk/parts/Shared'),
    import('./ui/desk/FirstTrade'),
  ]);
  const useOne = <T,>(of: { read(): object; watch(f: () => void): () => void } | undefined, pick: (value: T) => unknown) => {
    const now = core.useFeed((of ?? plug.positions) as never) as { value?: T };
    return now.value === undefined ? undefined : (pick(now.value) as never);
  };
  const mkt = (id: string) => (all: readonly { id: string }[]) => all.find((m) => m.id === id);
  const deskParts: [string, () => JSX.Element | null][] = [
    ...['BTC-PERP', 'SOL-PERP'].map((id): [string, () => JSX.Element | null] => [
      `holding ${id}`,
      () => {
        const r = useOne<readonly { market: string }[]>(plug.positions, (all) => all.find((p) => p.market === id));
        return r ? (
          <>
            <holding.HoldingCost r={r} />
            <shared.Share row={r} />
          </>
        ) : null;
      },
    ]),
    ...['BTC-PERP', 'ETH-PERP'].map((id): [string, () => JSX.Element | null] => [
      `market ${id}`,
      () => {
        const m = useOne(plug.markets, mkt(id) as never);
        return m ? (
          <>
            <holding.NextFunding m={m} />
            <snapshot.Snapshot m={m} />
            <snapshot.LastWeek m={m} />
            <price.StopHistory m={m} anchor="3127" stop="3030" side="long" />
          </>
        ) : null;
      },
    ]),
    ['risks', () => <waits.RiskList />],
    ['leaving', () => <waits.LeavingLine />],
    [
      'receipt',
      () => {
        const t = useOne<readonly object[]>(plug.trades, (all) => all.find((x) => (x as { closedAt: number | null }).closedAt));
        return t ? <saidWas.TradeReceipt trade={t} /> : null;
      },
    ],
    ['first', () => <take.FirstSteps orders={false} />],
    ...['what did i pay in fees', 'am i safe', 'what happened while i was away', 'my win rate', 'how much funding did i pay this week'].map(
      (text): [string, () => JSX.Element] => [`answer ${text}`, () => <answer.Answer text={text} clear={nothing} />],
    ),
  ];
  const views: View[] = [
    ['glass home', () => <Glass plug={plug} />],
    ['phone home', () => <Phone plug={plug} />],
    ['glass own home', () => inHouse(<GlassHome under={false} dock={null} />)],
    ['phone own home', () => inHouse(<PhoneHome under={false} />)],
    ...(
      [
        ['BTC', 'BTC-PERP', '52000'],
        ['BTC', 'BTC-PERP', '46900'],
        ['SOL', 'SOL-PERP', '160'],
        ['ETH', 'ETH-PERP', '2900'],
        ['SOL', 'SOL-PERP', '130'],
      ] as const
    ).map(([id, market, price]): View => {
      const spot = there.makeSpot(),
        Page = () => {
          const a = useAsset(id);
          return a ? (
            <>
              <there.ThereSays a={a} market={market} spot={spot} />
              <there.There a={a} market={market} spot={spot} />
              <there.ThereActs a={a} market={market} at={0} spot={spot} or={null} />
            </>
          ) : null;
        };
      spot.set(price);
      return [`phone there ${id} ${price}`, () => inHouse(<Page />)];
    }),
    ['glass money', () => inHouse(<MoneyRoom {...room} />)],
    ['glass activity', () => inHouse(<ActivityRoom {...room} />)],
    ['glass markets', () => inHouse(<MarketsRoom {...room} />)],
    ['phone money', () => inHouse(<phone.MoneyRoom />)],
    ['phone activity', () => inHouse(<phone.ActivityRoom />)],
    ['phone markets', () => inHouse(<phone.MarketsRoom />)],
    ...pages.flatMap((page, i): View[] => [
      [`glass ${nameOf(page)}`, () => inHouse(<Stage {...room} trail={[page]} />)],
      [
        `phone ${nameOf(page)}`,
        () =>
          inHouse(
            <SheetIs
              sheet={{ id: i, page: page as never, out: false, line: null }}
              at={0}
              z={1}
              next={null}
              from={null}
              top
              close={nothing}
              stay={() => true}
              gone={nothing}
              under={() => null}
            />,
          ),
      ],
      [`column ${nameOf(page)}`, () => inHouse(<PageOf page={page} />)],
    ]),
    ...(['book', 'trades', 'ticket'] as const).flatMap((kind) =>
      (['BTC-PERP', 'SOL-PERP', 'ETH-PERP'] satisfies MarketId[]).map((market): View => {
        const Panel = desk[kind];
        return [`desk ${kind} ${market}`, () => onDesk(<Panel market={market} {...box} />)];
      }),
    ),
    ...deskParts.map(([name, Part]): View => [`desk ${name}`, () => onDesk(<Part />)]),
    ...(['watchlist', 'account', 'positions', 'orders', 'history', 'funding'] as const).map((kind): View => {
      const Panel = desk[kind] as (props: object) => JSX.Element;
      return [`desk ${kind}`, () => onDesk(<Panel market="BTC-PERP" {...box} />)];
    }),
  ];
  return { views, times };
}
const quiet = async (ms = 400): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const QUESTIONS = [
  'how much do i have',
  'how much sol do i have',
  'how much eth do i own',
  'how much money is in trading',
  'what is in my wallet',
  'where is my money',
  'how much can i spend',
  'how much can i withdraw',
  'which coins do i have',
  'what did i make today',
  'what did i make this week',
  'what did i make this month',
  'what did i make yesterday',
  'how much did i lose last month',
  'what did i make in total',
  'what did i pay in fees this month',
  'what did i pay in fees',
  'how much funding did i pay',
  'why am i down',
  'why am i up today',
  'my last trade',
  'my best trade',
  'my worst trade',
  'my win rate',
  'which coin made the most',
  'which coin cost me most',
  'my leverage',
  'open trades',
  'open orders',
  'my alerts',
  'my pnl',
  'which trade is losing',
  'when is the next funding',
  'what does my btc cost a day',
  'am i safe',
  'can i walk away',
  'what can i lose',
  'how much is at risk',
  'when do i get liquidated',
  'where is my btc liquidated',
  'what did i pay for btc',
  'my entry in sol',
  'when does my money arrive',
  'what did i deposit',
  'who did i send money to',
  'how much did i withdraw',
  'what if btc falls 10%',
  'what if sol rises 20%',
  'what if everything falls 10%',
  'what if everything goes to zero',
  'what if btc hits 47000',
  'what if eth doubles',
  'should i buy btc',
  'will sol rise',
  'why is sol down',
  'btc vs sol',
  'price of eth',
  'how did btc do this week',
  'btc all time high',
  'how is the market',
  'what are the fees',
  'what happened while i was away',
  'what is liquidation',
  'my stops',
  'which trades have no stop',
  'how much would i make if my target hits',
  'how is my sol',
  'how is my btc doing',
  'my orders in eth',
];

// ---------------------------------------------------------------- what a screen tells

interface Said {
  /** The words a figure stands beside, every number in them as #: "BTC · Exit" in a table, its own sentence, or else the last words before it. */
  readonly words: string;
  /** The figures it tells there, in their order. */
  readonly figures: string;
}
type Seen = ReadonlyMap<string, { readonly said: readonly Said[]; readonly lines: readonly string[] }>;
const FIGURE = /[+−-]?\$?\d[\d,]*(?:\.\d+)?(?:[KMB]\b)?%?×?/g;
/** Not a count: it has a sign of money or percent, or it is written as a price. */
const MONEY = /[$%×.,]/;
/** Dates and times are no figures of an account. */
const CLOCK =
  /\b\d{1,2}:\d\d(:\d\d)?\b|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*( \d{4})?\b|\b(November|December) \d{4}\b|\b\d+ (s|min|h|hours?|minutes?|days?)\b|0x[0-9a-f…]+|http\S+/gi;
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();
const masked = (text: string): string => plain(text.replace(CLOCK, '~').replace(FIGURE, '#'));
/** Digits drawn apart ("$14,168" and ".73", or a box for each) are one figure. */
const joined = (texts: readonly string[]): string[] => {
  const all: string[] = [];
  let apart = false;
  for (const text of texts) {
    const before = all.at(-1) ?? '',
      digit = /^(\d|[,.%])$/.test(text),
      goesOn = (/^[+−]?\$?[\d,]+$/.test(before) && /^\.\d+$/.test(text)) || (digit && (apart || /^[+−]?\$$/.test(before)));
    if (goesOn) all[all.length - 1] = before + text;
    else all.push(text);
    apart = goesOn && digit;
  }
  return all;
};
function readFrom(box: Element) {
  const said: Said[] = [],
    lines: string[] = [];
  let words = '',
    texts: string[] = [],
    cell: Element | null = null;
  const take = (all: readonly string[], under: string | null): void => {
    for (const line of joined(all).map(plain).filter(Boolean)) {
      const text = line.replace(CLOCK, '~'),
        rest = masked(line),
        own = /[A-Za-z]/.test(rest),
        figures = text.match(FIGURE);
      lines.push(line);
      if (own && !under) words = rest;
      if (figures?.some((it) => MONEY.test(it)))
        said.push({ words: (under ?? (own ? rest : words)).slice(0, 70), figures: figures.join(' ') });
    }
  };
  const flush = (): void => {
    const row = cell?.closest('tr'),
      head = row && cell?.closest('table')?.querySelectorAll('thead th')[[...row.children].indexOf(cell!)]?.textContent;
    take(texts, head ? `${/[A-Z]{3,}/.exec(row.textContent!)?.[0] ?? ''} · ${plain(head)}` : null);
    texts = [];
  };
  for (const one of box.querySelectorAll('[aria-label],[aria-valuetext],[title],input')) {
    const named = plain(['aria-label', 'aria-valuetext', 'title'].flatMap((it) => one.getAttribute(it) ?? []).join(' · '));
    const text = one instanceof HTMLInputElement && one.type !== 'range' ? `${named}: ${one.value}` : named;
    if (/\d/.test(text)) take([text], null);
  }
  words = '';
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const at = walk.currentNode.parentElement!;
    if (at.closest('style,script,svg,option')) continue;
    if (at.closest('td') !== cell) {
      flush();
      cell = at.closest('td');
    }
    texts.push(walk.currentNode.textContent!);
  }
  flush();
  return { said, lines };
}

// ---------------------------------------------------------------- what is true

//TABLE-BEGIN
const TRUE_NOW = `
 → $14,168.73 | +$297.50 | $14,466.23 | −$535.50 | $13,633.23 | −$145.10 | $14,023.63 | −$16.93 | $14,151.80 | +$380.53 | $14,549.25 | $50,250 | $151.30 | $3,127.4 | 2911.6 | 56,000 | 52,000 | 0.01 | 49,500
 · Buy → 0.00 | 0.06 | 0.36 | 0.84 | 0.02 | 0.20
 · High → 50,250 | 50,602 | 48,592 | 46,079 | 3,127.4 | 3,149.3 | 3,024.2 | 2,867.8
 · Low → 50,250 | 49,044 | 48,190 | 47,687 | 46,682 | 44,170 | 41,657 | 42,160 | 3,127.4 | 3,052.3 | 2,999.2 | 2,967.9 | 2,905.4 | 2,749.0 | 2,592.6 | 2,623.9
 · Sell → 0.00 | 0.26 | 0.68 | 0.16
 · Size → $25.0K | $100K | $500K | $1.00M | $1.00K | $5.00K | $10.0K | $250K
# # won → 2, 1 | 1, 1
# BTC → 0.17 | $8,542.50 | twice 0.17 | 0.11
# BTC at # → 0.17 48,700 | 0.11 47,010 | −$66.22 | 0.11 46,450
# BTC at # · fee # → 0.17 48,700 $3.73 | 0.11 46,450 $2.29 | 0.11 47,010 $2.33 | −$63.93
# BTC, # → 0.17 $8,543 | +$263.50 | +15.9% | 0.17 $8,542.50
# ETH → 0.0321 | $100.39 | +$1.97 | +2.00% | 0.159 | 1.4 | 0.0221 | 0.01 | twice 0.0321 | 0.1555
# ETH at # → 1.4 3,190.5 | +$83.94 | 1.4 3,127.7
# ETH at # · fee # → 1.4 3,127.7 $1.97 | 1.4 3,190.5 $2.01 | +$85.91
# ETH · # → 0.159 $497.27
# SOL → 6.25 | $945.00 | −$28.75 | −2.95% | 11.5 | $3,479.90 | 0.6577039 | 3.3
# SOL at # → 23 149.2 | 6.25 140 | 23 149.20
# SOL at # · fee # → 23 149.20 $1.54
# SOL you own → 6.25 | 151.20 | −2.95%
# SOL, # → 23 $3,480 | −$48.30 | −9.9% | 23 $3,479.90
# SOL, ~ → 6.25
# USDC → $717.17
# USDC available in trading → $6,543.21
# USDC available in your wallet → $717.17
# USDC in vaults at the exchange isn’t counted → 404.04
# a day → −$0.41 | +$0.50
# a usual day → 1.1× | 0.9× | 0.7×
# above now → 10.4%
# above the mark price now → 4.4% | 0.5% | 1% | 2% | 3% | 5% | 11.4%
# above the price now → 12.4% | 5% | 10% | 15% | 25% | 50%
# against each trade → 5%
# and # → −3.4% +2.8%
# arrived in trading → $2,814.40
# at # → 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450
# at worst, if it rises # → $465.42 10.9%
# away → 3.0% | −$17.86 | 2.6% | 10.9% | 61.5%
# below now → 6.3% | 11.6%
# below the mark price now → 1.5%
# below the price now → 7.4%
# came in → $2,814.40
# can go → $717.17 | $6,543.21
# ended, # won → −$66.22 | +$83.94
# ended, ~ → −$66.22 | +$83.94
# fee → $1.54 | $3.73 | $1.97 | $2.29
# for one, or press on the chart → 151.20
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10%
# if it only fills at # → −$18.05 155.87 | −$17.36 3,034.3
# in fees in the last ~ → −$15.47
# in funding this week → −$0.52
# is on its way to your wallet → $60.50
# levels → 400.0 | 300.0
# losing trade, # together → 1 −$48.30
# of # → 0 0.83
# of # ended between # and # → 8 10 −3.4% +2.8% | 8 10 +0.3% +6.5% | 8 10 +6.5% +7.2%
# of # filled → 0 0.83 | −5% | −2% | −1% | +1% | +2% | +5%
# of everything you have → 6.7% | $945.00 | −$28.75 | −2.95% | 0.7% | $100.39 | +$1.97 | +2.00%
# of it can leave now → $7,360.77
# open → +$215.20
# open trades, # together → 2 +$215.20
# opened at # → −$10.49 151.29 | −$10.17 3,127.5
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4
# to your wallet → $60.50
# usual → 0.9× | 1.1× | 0.7×
# → # SOL → $875.00 6.25
#, amount → 25% | 50% | 75%
#, loss at the auto-close → 0.5% | 1% | 2% | 3%
#, worth → 25% | 50% | 75%
#, you pay → 25% | 50% | 75%
#, you sell → 25% | 50% | 75%
#d → $15.47 | −$0.52
#h change → +2.53% | +2.00%
#h high → 50,990 | +$381.21 | 158.40 | −$214.85 | 3,161.2 | +1% | 3,158.7 | +$4.41
#h low → 48,620 | −$21.50 | 149.90 | −$19.27 | 3,021.9
#h volume → $913M | $455M
%, you lose → $427.13
, # in fees → $1.00
, # of equity from now if it fills at the auto-sell. From its entry it → 4.4% $279.79
, # of equity. → 3.8%
, coin → 151.20 | −2.95%
, since you got in → +$561.00 | −$279.78 | −$248.40 | +$441.60
. Only dollars can leave → $945.00
A long of # pays → $1,000
After reserve → $7,011.11
Alert → 52,000 | 46,900 | 160.00 | 2,900.0 | 130.00
All it costs, fees included → $0.16 | $0.06 | $0.08
All of it now → +$259.32 | −$49.91
All your money → $14,168.73
All your places together → $14,168.73
Amount → $100 | $500 | $1,000 | $5,000 | $20 | $50 | $200 | 25% | 50% | 75%
Amount: # → 0.01
Arrives → $100.00 | $99.00
Ask → 3,127.5
Ask · Limit at # → 151.31 | 151.32 | 151.33 | 151.34 | 3127.5 | 3127.6 | 3127.7 | 3127.8
Asks → 43%
At → 52,000 | +3.48% | 46,900 | −6.67% | 160.00 | +5.75% | 2,900.0 | −7.27% | 130.00 | −14.08% | −5% | −2% | −1% | +1% | +2% | +5%
At a price → 3,127.4 | 50,250
At auto-close → −$12.96
At auto-sell → −$12.60
At or above → $1235 | +1.1% | +5.8% | +1% | +2% | +3% | +5%
At or below → 6.9%
At this price → 3,400.0 | 8.7%
At worst → −$288.40
Auto-close → +2.6%
Auto-close covers → 3.3
Auto-sell → 47,100 | −$539.10 | 133.70 | −$40.35 | −$40.36 | 11.6% | −3.0% | −$279.79 | 3,064.9 | −$12.60
Auto-sell price: # → 3,033.6
Auto-sell set → −$427.13
Auto-sell, a price: # → 3033.6
Auto-sell, from now → 47,100 | −$539.10 | 6.3%
Available → $7,011.11
Available after → $6,939.74
Available now # → $7,011.11
BTC → 50,250 | +2.53%
BTC # lower: → 6.3% | −$539.11
BTC #, SOL # → +2.5% −3.1% | +6.4% +6.4% | +3.8% +3.8%
BTC auto-sell → 47,100 | −$539.10 | 6.3%
BTC bought → −$66.22
BTC cost you most: # → −$70.40
BTC funding → −$0.16
BTC is nearest: its price has to fall # → 61.5%
BTC long → +$263.50 | $1,708.50
BTC long # → 5× | 50,250 | +2.53% | +$263.50
BTC long #, at # → 5× 19,344
BTC long, # → $8,542.50 | 5×
BTC long, to its auto-sell → −$539.10
BTC moved down at least # from the daily open on # of the last # compl → 3.10% 0 89 3.10% 0 89
BTC short #, ending not known → −$66.22
BTC short, ~ → −$66.22
BTC target → 55,500 | +$888.25 | 10.4%
BTC trades → −$70.40
BTC ±#, SOL ±# → 2.8% 2.8%
BTC · Entry → 48,700
BTC · Fee → $3.73 | $2.33 | $2.29
BTC · Liquidation → 19,344 | 61.5%
BTC · Margin → $1,708.50
BTC · Mark → 50,250
BTC · Open P&L / ROE → +$263.50 | +15.9%
BTC · Price → 47,100 | 55,500 | 48,700 | 47,010 | 46,450
BTC · Realised → −$61.60
BTC · Size → 0.17 | 0.11
BTC · Stop → 49,245
BTC · Stop / target → 47,100 | 55,500
BTC · Value → $8,542.50
BTC, # traded → $913M | 50,250 | +2.53%
BTC, SOL: # so far. Show them · BTC, SOL: # so far. Show them → +$215.20 +$215.20
BTCBTC · Amount → −$0.14 | −$0.15 | −$0.16
BTCC · Price → 46,500
Bar: the middle # of past moves → 80%
Behind trades → $2,222.22
Behind your open positions → $2,222.22
Best and worst → −$66.22 | twice −$66.22 | +$83.94 | twice +$83.94
Best day, to its high → +3.0%
Bid → 3,127.3 | −1% | 3,096.1 | −$7.75
Bid / ask → 50,249 | 50,251 | 3,127.3 | 3,127.5
Bid · Limit at # → 151.29 | 151.28 | 151.27 | 151.26 | 3127.3 | 3127.2 | 3127.1
Bitcoin → 50,250 | +2.53%
Bitcoin is up # in a week → 6.38%
Bitcoin long # → 5× | 50,250 | +2.53%
Bitcoin stands # under its highest price → 29%
Booked since ~ → −$70.40
Bought → 6.25
Bought at # → 140.00 | +$69.40
Brought, all costs inside → +$83.94 | −$66.22
Buy # → 0.83 | 2,911.6 | 6.9%
Buy # ETH → 0.83 | 2,911.6 | 6.9%
Buy back if the mark price rises to → 0.5% | 1% | 2% | 3% | 5%
Buy limit → 2,911.6
By its price → +$87.92 | −$61.60
Came in → +$2,814.40
Can leave now → $6,543.21 | $13,290.67 | $7,360.77 | $6,543 | $817 | $817.56
Can lose → 25% | 50% | 75% | 0.5% | 1% | 2% | 3%
Closed → +$83.94
Closed, whole or in part → +$26.32 | +$87.92
Coins → $945.00 | 6.7%
Coins, the middle one → +2.00%
Costs covered → 48,747 | +$0.08 | 149.06 | +$0.06
Cross · # → 5× | 1×
Current exits → −$171.38 | −5% | +$122.48
Day → +2.5% | −3.1% | +2.0%
Day by day. Enter shows what happened on it · Today, # → −$2.90
Dec → −$2.29 | twice −$2.29
Deposited → +$2,814.40
Dollars → 92.6% | $717.17 | $13,123.34 | $12,345.67
Dollars in trading → $12,345.67 | $12,445.67 | $12,245.67
Dollars in your wallet → $717.17 | $617.17 | $816.17
E → 3,400.0 | 8.7%
ETH → 25% | 50% | 75% | 0.0321 | 3,127.4 | +2.00% | 3,400.0
ETH buy at # → 2,911.6
ETH long #, ending not known → +$83.94
ETH long, ~ → +$83.94
ETH moved down at least # from the daily open on # of the last # compl → 3.10% 0 89 3.10% 0 89
ETH sold → +$83.94
ETH · At stop → −$12.88
ETH · Fee → $2.01 | $1.97
ETH · Margin → $499.75
ETH · Mark → 3,127.4
ETH · Price → 2,911.6 | 3,190.5 | 3,127.7
ETH · Realised → +$87.92
ETH · Size → 0.159 | 0.83 | 1.4
ETH · Stop → 3,064.9
ETH · Value → $497.27
ETH, # traded → $455M | 3,127.4 | +2.00%
Entry → 48,700 | 3.1% | 149.20 | 1.4% | −$7.91 | −$3.16 | 0.17
Equity over ~, low #, high #, change # → $13,211.01 $13,290.67 +$71.52
Est. round trip → $0.52 | $0.47
Estimated from now, including the exit fee. Not counted. # USDC in vau → 404.04
Estimated loss from now, including the exit fee → −$155.74
Ethereum → +$1.97 | +2.0% | 0.0321 | 3,127.4 | $100.39 | +2.00% | 0.7%
Ethereum fell # or more within a day on none of the last ~. → 7.3% | 3.0%
Ethereum is at #, up # in ~ → 3,127.4 2.00%
Everything you have → $14,168.73 | +$73.49 | +0.52% | $14,168
Everything you’d have → $14,466.23 | +$297.50 | $13,633.23 | −$535.50 | $14,023.63 | −$145.10 | $14,151.80 | −$16.93 | $14,549.25 | +$380.53
Fee → $2.01 | $1.54 | $0.60 | $2.33 | $1.00
Fees → −$15.47 | −$3.73 | −$3.98 | −$1.54 | −$4.62 | −$13.18 | −$7.71 | $0.00
Fees and funding so far → −$4.18 | −$1.61
For futures → $12,345.67
Free → $6,543.21 | 46.2%
From its top → −29%
From now, # of your # trades can lose about # at the auto-sell → 1 2 $539.10
From now: → −$70.00 | +$117.50
From the mark price now → +4.4% | +11.4% | −1.5%
From the price now → +3.5% | −7.4% | +12.4%
From trading to your wallet → $60.50
From your entry → 149.20 | −$205.65
From your wallet to trading → $717.17
Funding → −$0.52 | −$0.45 | $0.00 | −$0.07 | +0.0017% | −$0.16
Funding, past ~ → −$0.45 | −$0.07
Futures → 0.045% | 0.015%
High → 50,990 | 158.40 | 3,161.2
Highest ever → 70,350 | 211.82 | 4,378.4
Highest, ~ → 70,350
Hourly · # bars → +2.53% | −3.07% | +2.00%
Hyperliquid → $13,290.67
If Bitcoin falls #, you lose # → 10% $535.50 | 6.5% $535.50
If Ethereum rises #, you make # → 100% $100.39
If Solana rises #, you lose # → 20% $191.88
If every auto-exit fires → −$539.10
If every target is reached → +$888.25
If everything falls #, you lose # → 10% $372.51
If everything goes to zero, you make # → $318.01
If it fires, your SOL makes → −$1.00
If it gets there, you make → +$186.74
If it gets there, your SOL makes → +$186.74
If the auto-close fires, # → +2.6%
If the auto-sell fires, # → −3.0% | −$17.86
In a day → −$3.44 | +$2.82 | −$17.22 | +$14.11 | −$98.17 | +$119.85 | −$294.20 | +$240.98 | −$32.55 | +$26.66
In a month → +3.81% | +3.80%
In a week → +$0.32 | +$6.52 | +$1.61 | +$32.60 | −$226.89 | −$11.21 | +$27.51 | +$556.97 | +$3.04 | +$61.61 | +6.38%
In at → 48,700 | 149.20 | 3,127.7 | +2.0% | 46,450 | −1.2%
In at # → 48,700 | 149.20 | twice 48,700
In coins. Only dollars can leave the trading account → $945.00
In the last ~ → +$73.49
In trading → 6.25 | $945.00 | −2.95%
In your wallet → 0.0321 | $100.39 | +2.00%
In your wallet, coins and dollars → $817.56
In ~ → −$28.75 | +$1.97 | +2.53% | −3.07% | +2.00%
Index → 50,250 | 3,127.4
Isolated · # → 7×
It cost so far → −$4.18 | −$1.61
It cost you # each. → 140.10
It is → $14,168.73
It is yours, kept in trading → 151.20 | −2.95%
It made → +$83.94
It was → $10,803.71
Kept back → $3,580.24 | 25.2%
Kept by Hyperliquid, → +$71.52
Kept by: Hyperliquid → $13,290.67 | +$71.52
Kept by: Only you → $817.56
Leverage → 1× | 2× | 3× | 5× | 10× | 20×
Liq. # → 167.97
Liquidation → 19,344 | 167.86 | −$432.53 | 10.9% | −$279.79
Long → $8,543 | 47,100 | 55,500 | +$263.50 | +15.9% | 1.4 | +$83.94
Long # → $1,000
Longs pay shorts → +0.0017%
Low → 48,620 | 149.90 | 3,021.9
Made by your trades since ~ → +$10.33
Made you in #h → +$1.97
Margin + fee → $71.14 | $0.23 | $488.76 | $0.22
Margin used → 18.0%
Mark → 50,250 | +5% | +$255.47 | 151.30 | −$51.48 | 3,127.4
Monday ~ → −$64.53
Monday ~, #, # of # won → −$64.53 0 1
Money arrives → +$60.50
Month → +3.8%
Move it from your wallet to trading → $717.17
No auto-close → −$174.00
No target → −$48.30 | −9.9% | −$539.10
Now → $7,011.11
Of everything you have → 6.7% | 0.7%
On its way → $60.50 | 0.4%
Only you → $817.56
Only you have the key → $817.56
Only you hold it → $817.56
Open P&L → +$263.50 | +$215.20
Open interest → $754M | $46.9M
Open on the desk → 48,620 50,990 | 149.90 158.40 | 3,021.9 3,161.2
Open since ~, ~ → +$259.32 | −$49.91
Open trades → +$215.20
Out at → 3,190.5 | 47,010
Position at price → −5%
Price → 140.00
Price change · # at # estimated # → −5% 47,738, −$171.38
Price change · # at #, estimated # → −5% 143.74 +$122.48 | −5% 2,971.0 −$12.60
Price now → 50,250 | 151.30 | 3,127.4
Price of one → 160.00
Price of one, on average → 151.19 | 151.21
SOL → 0.045% | 0.015% | $945.00 | 25% | 50% | 75% | 151.30 | −3.07%
SOL has no auto-close. # higher · Liquidation: → 10.9% | −$380.88
SOL is nearest: its price has to rise # → 10.9%
SOL short → −$48.30 | $513.72
SOL short # → 7× | 151.30 | −3.07% | −$48.30
SOL short #, at # → 7× 167.86
SOL short, # → $3,479.90 | 7×
SOL sold → $3,431.60
SOL trades → −$2.21
SOL you own, auto-sell → 133.7 | −$109.75 | 11.6% | 133.70
SOL you own, to its auto-sell → −$109.75
SOL · Entry → 149.20
SOL · Fee → $1.54 | $0.60
SOL · Liquidation → 167.86 | 10.9%
SOL · Margin → $0.00 | $513.72
SOL · Mark → 151.30
SOL · Open P&L / ROE → −$48.30 | −9.9%
SOL · Price → 149.20 | 140.00
SOL · Size → 3.28 | 6.25
SOL · Stop → 148.27
SOL · Value → $496.30 | $3,479.90
SOL, # traded → $87.4M | 151.30 | −3.07%
SOL, BTC → −$0.36
SOLSOL · Amount → −$0.07
Sell if it falls to → 2% | 3% | 5% | 8% | 12%
Sell if the mark price falls to → 1% | 2% | 3% | 5% | 8%
Sell when it reaches → 5% | 10% | 15% | 25%
Sell when the mark price reaches → 5% | 10% | 15% | 25%
Sending from trading costs # and takes ~ → $1.00
Share → 47,100 | 55,500
Short → $3,480 | 0.11 | −$66.22 | −$48.30 | −9.9%
Since then → +$69.40
Size step → $499.26 | $486.33
So far → +$263.50 | +15.9% | −$48.30 | −9.9%
Solana → 6.7% | −$28.75 | −3.0% | 6.25 | 151.20 | $945.00 | −2.95% | −3.07% | 151.30
Solana is down # in ~. The reason isn’t known here → 3.07%
Solana rose # or more within a day on none of the last ~. → 2.6%
Solana short # → 7× | 151.30 | −3.07%
Spread → 0.02 | 0.2
Spread # → 50,249 | 40.00000 | 40.000 | 50,248 | 80.00000 | 120.000 | 50,247 | 120.00000 | 240.000 | 50,246 | 160.00000 | 400.000 | 0.02 | 151.29 | 40.00 | twice 40.00 | 151.28 | 80.00 | 120.00 | 151.27 | twice 120.00 | 240.00 | 151.26 | 160.00 | 400.00 | 0.2 | 3,127.3 | 40.0000 | 3,127.2 | 80.0000 | 3,127.1 | 120.0000 | 3,127.0 | 160.0000
Spread # · Slippage # · Both fees # → $0.07 $0.00 $0.45 | $0.03 $0.00 $0.44
Still open, at the price of now → +$263.50 | −$48.30
Still open, counts on the day it ends → +$215.20 | +$12.62
Stop here → −$251.67
Sunday ~ → −$2.29
Sunday ~, #, no trade ended → −$2.29
Take half → +$219.77
Take profit → +$438.64
Target → 55,500 | +$888.25 | 3% | 5% | 8% | 12% | +$1,147.57
Target, from now → 55,500 | +$888.25 | 10.4%
Tells you → 3,400.0 | 8.7%
Tells you: ETH → 3,400 | 8.7% | 3,400.0
That is # away. → 10.9%
The exchange closes it by force at → 167.86
The exchange keeps it back → $3,580.24
The price has to go → 6.9%
This close alone → +$85.91 | −$63.93
Time → 50,250 | 0.37000 | 151.30 | 0.37 | 3,127.4 | 0.3700
To liquidation from there → 62.8% | 4.9% | 29.1%
Today → −$2.90
Today, #, no trade ended → −$2.90
Total → 50,251 | 30.00000 | 30.000 | 50,252 | 60.00000 | 90.000 | 50,253 | 90.00000 | 180.000 | 50,254 | 120.00000 | 300.000 | 50,250 | 151.31 | 30.00 | twice 30.00 | 151.32 | 60.00 | 90.00 | 151.33 | twice 90.00 | 180.00 | 151.34 | 120.00 | 300.00 | 151.30 | 3,127.5 | 30.0000 | 3,127.6 | 60.0000 | 3,127.7 | 90.0000 | 3,127.8 | 120.0000 | 3,127.4
Traded → $913M | $87.4M | $455M
Traded in #h → $913M | $87M | $455M
Trades → $2,222.22 | 15.7%
Trades closed → +$26.32
Trades in steps of # ETH. Size rounds down. → 0.0001
Trades in steps of # SOL. Size rounds down. → 0.01
Trading → $13,290.67 | −$14.47 | −$12.18 | +$71.52
Trading made, ~ to today → +$10.33
Trading to your wallet costs # and takes ~ → $1.00
Trading, can leave now → $6,543.21
Trading: # → $13,290.67
Try #k, # or =#/# · Drag to adjust → 2 0.5% 1000 3 | 154.33 | 3064.9
Try BTC long at # → 1×
Try ETH long at # → 1×
Try SOL long at # → 1×
Try exit · net → +5% | 3,283.8 | +$23.85 | +2.5% | 3,205.6 | +$11.70
USDC → 10% | 25% | 50%
USDC deposited → +$2,814.40 | $14,169 | +0.52%
USDC withdrawn → −$61.50
Under its highest price → −29%
Until now # → 55,500 | 5% | 10% | 15% | 25% | 50% | 47,100 | 1% | 2% | 3% | 8% | 133.70 | 12%
Usual day → 2.8%
Waits for its price → 3,127.4 | +2.00%
Week → +6.4%
What # could do → $100 | $500 | $3,480 | $8,543 | $945
What came out → +$83.94 | −$66.22
What fits · → $7,011.11 | $500.00
When BTC closes the hour below # close half of BTC → 46,500,
When it reaches → −10% | −5% | −2% | +2% | +5% | +10%
With this order → −$12.60 | −5%
Withdrawals → −$1.00
Without an auto-close you can lose about # if it rises #. An auto-clos → $465.42 10.9%
Worst day, to its low → −3.7%
Worst price → 150.54 | 3,143.1
Worth → $4,466.70 | $875.00 | $5,171.10
Year → −20% | $14,168.73 | +$498.77 | $13,290.67 | +$71.52
Yesterday → +$80.05
Yesterday, #, # of # won → +$80.05 1 1
You add to your short → 151.30 | −3.07%
You added → +$2,814.40
You are up # in ~ → $73.49
You can use # → $7,011.11 | $25 | $100 | $500 | $1,000 | $5,000 | $6,829.86
You can use # in trading → $7,011.11
You earn when it rises → 3,127.4 | +2.00%
You get → $479.92 | $479.93
You get about → $302.24 | $874.61 | $1,062.34
You get about, after fees → $874.61 | $1,062.34
You get at least → $300.74 | $479.92
You get dollars in trading → 151.20 | −2.95%
You got in at → 48,700
You have # → $14,168.73
You have # SOL → 6.25
You have now → $14,168.73
You made # since ~ → $608.70
You own → $945.00
You own # ETH, worth # → 0.0321 $100.39
You own # SOL, worth # → 6.25 $945.00
You pay → 25% | 50% | 75%
You pay #. The sender pays the network fee → $0
You pay at most → $99.99
You sell: # → 0.01
Your # ETH → 0.0321 | +$100.39
Your # ETH, from now → 0.0321 | −$7.30
Your # SOL → 6.25 | +$189.00
Your # SOL, from now → 6.25 | +$55.00 | −$109.38
Your BTC trades made # in all → $193.10
Your auto-sell until now → 47,100 | 133.70
Your best trade: ETH long, # → +$83.94
Your coins → +$76.02 | +$69.10 | +$74.95 | +$78.03 | −$104.54 | −$209.76
Your last trade: ETH long, # → +$83.94
Your long #, ends at its stop → 5× | −$535.50
Your long gets smaller → 50,250 | +2.53%
Your long, still open → +$263.50
Your open trades → +$520.34
Your other coins have no auto-sell, worth → $100.39
Your short #, closed by force → 7× | −$380.88
Your short #, worth # → 7× $3,480 | −$48.30
Your short #, ~ → 7×
Your stop at # sells your SOL on the way. → 133.70
Your stop closes it on the way, at #. → 47,100
Your target until now → 55,500
Your trades → +$491.66 | +$445.66 | −$267.97 | +$527.77
Your trades and other fees → +$100.27
Your trades are worth # times what lies in trading → 1.0
Your trades made # last month, costs inside → $0.00
Your trades made # this month, costs inside → $10.33
Your trades made # this week, costs inside → $12.62
Your trades made # yesterday, costs inside → $80.05
Your trading account, in ~ → +$71.52
Your wallet → $817.56 | 5.8%
Your wallet, can leave now → $817.56
Your wallet: # → $817.56
Your worst trade: BTC short, # → −$66.22
a day → −$0.41 | +$0.50
all fees inside → +$80.05 | −$64.53
all of it, at # → 47,100 | 55,500
all prices → +20%
at → $875.00 | 3% | 5% | 8% | 12% | twice 3% | twice 5% | 10% | 20% | 48,700 | 149.20
at # → 2,911.6 | 140.00 | 45,225 | 181.56 | 47,000 | 6,254.8
at least → 3.1%
at one auto-close, one stays open → +$888.25
at the end → $14,168.73 | $10,802.64
auto-sell → 61.5%
bought at → 140.00 | +$69.40
by its price, at worst → −$465.42
can leave now → $6,543
close it → $1,708.50 | $513.72
ending not known → +$83.94 | −$66.22
falls → −$427.13
fell → 1.46B
fell. Median move → +2.0% | $1.46B
held ~ → +$83.94 | −$66.22
in #h → +$498.77 | +3.65% | +$499 | +$550.62 | +4.04% | +$551 | 6.25 | 48,620 | 50,990 | 149.90 | 158.40 | 0.0321 | 3,021.9 | 3,161.2
in at # → 149.20
in trading → $817
long → +$263.50 | +15.9% | 47,100 | −$539.10 | 6.3% | 55,500 | +$888.25 | 10.4% | 19,344 | 61.5% | +$83.94
network fee → $1.00 | $60.50
no trade ended → −$64.53 | +$80.05 | −$2.90
of → +$83.94 | −$66.22 | 26.3
on its way → $60.50 | $1.00
only you hold it → $817.56
open trades, fees → −$7.39
perpetual → 50,250 | +2.53% | 151.30 | −3.07% | $50,250 | $151 | 3,127.4 | +2.00% | $3,127.4
put more in, or take some out → $513.72
rises → −$174.00
short → −$48.30 | −9.9% | 167.86 | 10.9% | −$66.22
times → −$0.36
worth → $8,542.50
you can lose about # if it rises # → $465.42 10.9%
~, ~ UTC → $10,802.64
~, ~ to ~, held ~ → +$83.94
~, ~ to ~, ~, held ~ → −$66.22
~, ~ · the whole trade, after fees → +$83.94 | −$66.22
· # stop → 2%
· #d → $15.47 | −$0.52
· one trade at a time · before fees → −$539.10
▲ Bids → 57%
`;
const TRUE_IF = `
# ETH → 0.0321 | $100.39 | +$1.97 | +2.00% | 2,814.7 | $90.35 | −$10.04 | 0.159 | 1.4 | 0.0221 | 0.01 | twice 0.0321 | 0.1555
# SOL → 6.25 | $945.00 | −$28.75 | −2.95% | 136.08 | $850.50 | −$94.50 | 11.5 | $3,479.90 | 0.6577039 | 3.3
Auto-sell hit → −$535.50
Back to now → $13,796 | −$372.51
Change by trade → −$267.97
Change from now → −$535.50 | +$347.99
Coins → $945.00 | 6.7% | −$104.54
Dollars in trading → $12,345.67 | $12,077.70 | $12,445.67 | $12,245.67
Esc → −10% $13,796
Ethereum → +$1.97 | +2.0% | 0.0321 | 3,127.4 | $100.39 | +2.00% | 0.7% | 2,814.7 | −$10.04 | $90.35
Fills → −$80.46
If every price falls # → 10%
Long → $8,543 | 47,100 | 55,500 | +$263.50 | +15.9% | twice 47,100 | −$272.00 | 1.4 | +$83.94
No target → −$48.30 | −9.9% | −$539.10 | +$299.69
Open → +$347.99
Open trades → +$215.20 | +$27.69
Projected account value → $13,796 | −$372.51
Short → $3,480 | 0.11 | 136.17 | −$66.22 | −$48.30 | −9.9%
Solana → 6.7% | −$28.75 | −3.0% | 6.25 | 151.20 | $945.00 | −2.95% | −3.07% | 151.30 | 136.08 | −$94.50 | $850.50
The time, or a move of every price · If everything falls # → 10%
Trades → $2,222.22 | 15.7% | −$267.97
buy at # → 2,911.6 | −$80.46
in #h → +$498.77 | +3.65% | +$499 | 6.25 | 48,620 | 50,990 | 149.90 | 158.40 | 0.0321 | 3,021.9 | 3,161.2
`;
const TRUE_THEN = `
# ETH → 0.0321 | $100.39 | +$1.97 | +2.00% | $90 | +11.98% | 0.159 | 1.4 | 0.0221 | 0.01 | twice 0.0321 | 0.1555
# SOL → 6.25 | $945.00 | −$28.75 | −2.95% | $844 | +11.98% | 11.5 | $3,479.90 | 0.6577039 | 3.3
Dollars in your wallet → $717.17 | $778 | $617.17 | $816.17
Ethereum → +$1.97 | +2.0% | 0.0321 | 3,127.4 | $100.39 | +2.00% | 0.7% | 2,792.8 | $90 | +11.98%
In your wallet, coins and dollars → $817.56 | $867
It was then → $14,168.73
Solana → 6.7% | −$28.75 | −3.0% | 6.25 | 151.20 | $945.00 | −2.95% | −3.07% | 151.30 | 135.02 | $844 | +11.98%
in #h → +$498.77 | +3.65% | +$499 | 6.25 | 48,620 | 50,990 | 149.90 | 158.40 | 0.0321 | 3,021.9 | 3,161.2
`;
const TRUE_PART = `
 → +3.5% | −6.7% | +5.8% | −7.3% | −14.1% | −$569.50 | −$200.10 | +$489.90 | $14,108.23 | $14,405.73 | $13,538.73 | $13,963.13 | −$7.30 | $14,100.93 | +$357.40 | $14,465.63 | $13,572.73 | $14,091.30 | $14,488.75 | $13,599.23 | $14,161.43 | $14,526.13 | $12,643.17 | $11,810.17 | $12,200.57 | $12,328.74 | $12,726.20
 · High → 151.30 | 152.36 | 146.31 | 138.74
 · Low → 151.30 | 147.67 | 145.10 | 143.58 | 140.56 | 132.99 | 125.43 | 126.94
# above the mark price now → 10% | 15% | 25% | 50%
# away → 1.9% | 4.5%
# below the mark price now → 2% | 3% | 5% | 8% | 12% | 1%
# below the price now → 2% | 3% | 5% | 8% | 12%
# not checked → 47,100, | 55,500, | 55,500 | +$263.50 | +15.9%
# of everything you have → 6.25 | 0.0321
#h high → +$389.30 | −$211.60
#h low → −$13.60 | −$16.10
, since you got in → −$306.00 | −$272.00
All your places together → $14,108.23
At or above → $11
At the target, # → −4.5%
Auto-close → +1.9%
Auto-close price: # → 51,200
Auto-sell → −$272.00
Auto-sell # not checked → 47,100,
Bitcoin → 0.9×
Bitcoin rose # or more within a day on none of the last ~. → 1.9% | 3.5%
Current exits → −$163.54 | +$125.58
Dollars → $13,062.84
Entry → $0.00
Equity over ~, low #, high #, change Unknown → $12,305.90 $12,370.90
Ethereum → 0.7×
Everything you’d have → −$569.50 | −$200.10 | +$489.90 | $14,405.73 | $13,538.73 | $13,963.13 | $14,100.93 | −$7.30 | $14,465.63 | +$357.40 | $13,572.73 | $14,091.30 | $14,488.75 | $13,599.23 | $14,161.43 | $14,526.13 | $12,643.17 | $11,810.17 | $12,200.57 | $12,328.74 | $12,726.20
If Bitcoin falls #, you lose # → 10% $854.25 | 6.5% $552.50
If Bitcoin falls #, you lose # on what could be read → 10% $854.25 | 6.5% $552.50
If everything falls #, you lose # → 10% $610.80
If everything falls #, you lose # on what could be read → 10% $610.80
If everything goes to zero, you lose # → $2,819.46
If everything goes to zero, you lose # on what could be read → $2,819.46
If the auto-close fires, # → +1.9%
In a day → −$25.39 | +$31.00
In a week → −$58.68 | −$2.90
Leverage → 40×
Liquidation → 61.5% | −$429.18 | −$272.00
Mark → +$263.50 | −$48.30
Open P&L → −$48.30
Price change · # at # estimated # → −5% 47,738, −$163.54
Price change · # at #, estimated # → −5% 143.74 +$125.58
Reading the newest. → $14,108 | $14,169 | +0.52%
SOL you own, to its auto-sell → −$109.38
Sell if the mark price falls to → 12%
Solana → 1.1×
Solana fell # or more within a day on none of the last ~. → 14.1%
Solana rose # or more within a day on none of the last ~. → 5.8%
Target → −4.5% | +$1,156.00
Target # not checked → 55,500,
Target price: # → 48,000
To liquidation from there → 58.8%
Try #k, # or =#/# · Drag to adjust → 148.27
What # could do → $900
What could be read → $14,108.23 | $14,108 | $945.00 | 6.25 | $100.39 | 0.0321
What could be read: # → $14,108.23
Year → $14,108.23
Your # SOL, from now → −$132.50
Your coins → −$1,045.39
Your long # → −$854.25 | −$552.50 | 5×
Your trades → −$506.26 | −$1,774.07
`;
//TABLE-END
const listed = (text: string): Map<string, Set<string>> =>
  new Map(
    text
      .split('\n')
      .filter(Boolean)
      .map((it) => [it.slice(0, it.indexOf(' → ')), new Set(it.slice(it.indexOf(' → ') + 3).split(' | '))]),
  );
const NOW = listed(TRUE_NOW),
  IF = new Map([...NOW, ...listed(TRUE_IF)]),
  THEN = new Map([...NOW, ...listed(TRUE_THEN)]),
  PART = listed(TRUE_PART);
/** Every figure on these screens that the account doesn't explain. Beside words nobody knows, any figure of the account will do. */
function untrue(seen: Seen, truth: ReadonlyMap<string, ReadonlySet<string>>, part?: typeof PART): string[] {
  const loose = new Set([...truth.values(), ...(part?.values() ?? [])].flatMap((all) => [...all].flatMap((it) => it.split(' '))));
  const wrong = new Set<string>();
  for (const [view, { said }] of seen) {
    let beside = '',
      before = new Set<string>();
    for (const { words, figures } of said) {
      if (words !== beside) before = new Set();
      beside = words;
      const here = truth.get(words),
        partly = part?.get(words);
      const twice = before.has(figures) && !here?.has(`twice ${figures}`) && here !== undefined;
      before.add(figures);
      const fine =
        here || partly ? here?.has(figures) || partly?.has(figures) : figures.split(' ').every((it) => !MONEY.test(it) || loose.has(it));
      if (!fine || (twice && !part))
        wrong.add(
          `${view}: “${words}” tells ${figures}${fine ? ' twice' : ''}; true there: ${[...(here ?? [])].join(' | ') || 'nothing, and no figure of this account is that'}`,
        );
    }
  }
  return [...wrong];
}

/** Words that say there is nothing, or that all is well. */
const TELLS =
  /\b(no|none|nothing|never|nobody|without|safe|empty|clear|can leave|every|all of|haven’t|hasn’t|don’t|didn’t|isn’t|aren’t|not|yet|set (one|an?)|add (one|an?)|first|zero|only|covered|protected|done|gone)\b|^[+−]?\$?0(\.0+)?%?$/i;
/** Words that say it isn't read. */
const UNREAD =
  /\b(un)?read(ing)?\b|unknown|(not|isn’t|aren’t) known|couldn|loading|check(ing|ed)|unconfirmed|a moment|can’t be (ruled|read)|fresh|not counted/i;
/** True whether or not anything was read. */
const ANYWAY =
  /^(Only your own money|Open your wallet first: it signs\.|Nobody can tell you that|We give no advice .*|(Bitcoin|Solana) (rose|fell) # or more within a day on none of the last ~\.|Digital money that no company .*|There will never be more than # million of them\.|If everything goes to zero, you lose #|SOL has no auto-close at the exchange\. .*)$/;
/** A heading beside its figure, or the choice of a form. */
const HEADING = /^(Can leave now|Spending, can leave now)$/;
/** Real faults of the app that these laws found. Whoever repairs one takes its line out. */
const KNOWN: readonly (readonly [view: RegExp, line: RegExp])[] = [
  // #19364
  [/ trades$/, /^no (auto-sell|target)$/],
  [/ share BTC-PERP$/, /^none$/],
  [/^phone exit BTC/, /^Set a target$/],
  // #19366
  [/ worth$/, /^Every trade has its auto-close\.$/],
  // The form of a trade that turns into one that makes theirs smaller, once theirs is read.
  [/ trade BTC .* short /, /^None$/],
];
/** What a screen says of nothing, or of all being well, only while something isn't read. */
function early(seen: Seen, whole: Seen): string[] {
  const wrong = new Set<string>();
  const count = (lines: readonly string[]) => {
    const all = new Map<string, number>();
    for (const line of lines.map(masked)) all.set(line, (all.get(line) ?? 0) + 1);
    return all;
  };
  for (const [view, { lines }] of seen) {
    const usual = count(whole.get(view)!.lines);
    for (const [line, often] of count(lines))
      if (
        often > (usual.get(line) ?? 0) &&
        TELLS.test(line) &&
        ![UNREAD, ANYWAY, HEADING].some((it) => it.test(line)) &&
        !KNOWN.some(([where, what]) => where.test(view) && what.test(line))
      )
        wrong.add(`${view}: “${line}”`);
  }
  return [...wrong];
}

// ---------------------------------------------------------------- the laws

/** How a page fills, and what is still on its way then or couldn't be read. After that, a full page that loses a part. */
const FIRST = {
  markets: 'read',
  prices: 'read',
  days: 'read',
  past: 'read',
  book: 'read',
  exchange: 'read',
  wallet: 'read',
  me: 'read',
  months: 'read',
  lists: 'read',
} as const;
const TRADES = { ...FIRST, positions: 'read', coins: 'read' } as const;
const MISSING: readonly Readonly<Record<string, 'read' | 'loading' | 'failed'>>[] = [
  { '*': 'loading' },
  { '*': 'failed' },
  { '*': 'loading', ...FIRST },
  { '*': 'loading', ...TRADES },
  { '*': 'failed', ...TRADES, account: 'read' },
  { '*': 'loading', ...TRADES, account: 'read', orders: 'read', worth: 'read' },
  { trades: 'loading', funding: 'loading', rules: 'loading', fees: 'loading', alerts: 'loading', deal: 'loading' },
  { orders: 'failed', 'coin stops': 'failed' },
  { prices: 'loading' },
  { account: 'failed' },
  { coins: 'loading', vaults: 'loading' },
  { trades: 'failed', funding: 'failed' },
  { positions: 'loading' },
];
const partly = new Map<string, Seen>();
let now: Seen, fallen: Seen, before: Seen;
const broken = new Map<string, string>();

beforeAll(async () => {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
  Element.prototype.animate = () =>
    ({
      currentTime: 0,
      cancel: nothing,
      finish: nothing,
      pause: nothing,
      play: nothing,
      addEventListener: nothing,
      finished: new Promise(nothing),
    }) as never;
  const pen = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'measureText' ? () => ({ width: 10 }) : /Gradient$/.test(String(key)) ? () => ({ addColorStop: nothing }) : nothing,
      set: () => true,
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => pen) as never;
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo = nothing;
      lineTo = nothing;
      closePath = nothing;
      rect = nothing;
      arc = nothing;
      roundRect = nothing;
      addPath = nothing;
      bezierCurveTo = nothing;
      quadraticCurveTo = nothing;
    },
  );
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
  w.lose(MISSING[0]!);
  const { openPlug } = await import('./live');
  const { plug } = openPlug();
  const { views, times } = await screens(plug);
  const roots: Root[] = [];
  const boxes = new Map<string, Element>();
  await act(async () => {
    for (const [name, draw] of views) {
      const box = document.body.appendChild(document.createElement('div'));
      const bad = (e: unknown) => broken.set(name, String((e as Error)?.stack).slice(0, 500));
      const root = createRoot(box, { onCaughtError: bad, onUncaughtError: bad });
      roots.push(root);
      boxes.set(name, box);
      root.render(draw());
    }
  });
  for (let i = 0; i < 2; i++) {
    await act(async () => vi.dynamicImportSettled());
    await quiet(800);
  }
  const again = async (): Promise<void> => {
    await act(async () => views.forEach(([, draw], i) => roots[i]!.render(draw())));
    await quiet();
  };
  const { toldOf } = await import('./ui/glass/stage-told');
  const look = (): Seen => {
    const seen = new Map([...boxes].map(([name, box]) => [name, readFrom(box)]));
    for (const question of QUESTIONS) {
      const told = toldOf(plug, question),
        box = document.createElement('div');
      for (const text of told ? [told.title, ...told.lines.flatMap((it) => [it.words, it.text]), told.topic?.text, told.foot] : [])
        if (text) box.appendChild(document.createElement('p')).textContent = String(text);
      seen.set(`asked ${question}`, readFrom(box));
    }
    return seen;
  };
  for (const missing of MISSING) {
    await act(async () => w.lose(missing));
    await quiet();
    partly.set(JSON.stringify(missing), look());
  }
  await act(async () => w.lose({}));
  await quiet(1200);
  await again();
  now = look();
  const goTo = async (moment: Moment): Promise<Seen> => {
    await act(async () => times.line.put(moment, true));
    await quiet(1500);
    return look();
  };
  fallen = await goTo({ is: 'if', move: -0.1, typed: true });
  before = await goTo({ is: 'then', t: Date.now() - 2 * DAY * MINUTE });
  //DUMP
  await act(async () => roots.forEach((root) => root.unmount()));
}, 60_000);
afterAll(() => void vi.useRealTimers());

// Catches: a figure from another source than the one beside it, a wrong sign, a figure before fees where it says after, a lost digit, on any screen of the
// glass, the desk, the phone or the columns, or in an answer; types can't tell one amount from another, and each screen's own test sees only that screen.
it('tells no figure that the account doesn’t explain: now, with every price 10% lower, and two days ago', () => {
  expect([...broken]).toEqual([]);
  // Whoever renames words here needs no new line above. But a law that finds hardly any of its words has gone blind.
  const seen = new Set([...now.values()].flatMap(({ said }) => said.map((it) => it.words)));
  expect([...NOW.keys()].filter((it) => !seen.has(it)).length).toBeLessThan(NOW.size / 4);
  expect(untrue(now, NOW)).toEqual([]);
  expect(untrue(fallen, IF)).toEqual([]);
  expect(untrue(before, THEN)).toEqual([]);
});

// Catches: a part told as the whole, or an old or empty value told as an amount, while a page fills or after a part of it stopped answering; the schemas hold
// what a service answers, never what a screen makes of no answer.
it('tells no other figure while something isn’t read', () => {
  for (const [missing, seen] of partly) expect(untrue(seen, NOW, PART), missing).toEqual([]);
});

// Catches: "none", "no orders", "$0", "set one" or "every trade has its auto-close" on a screen that hasn't read it, or couldn't; #19364 and #19366 stood in the
// app when this was written, with every other test green.
it('never says that there is nothing, or that all is well, because something isn’t read', () => {
  for (const [missing, seen] of partly) expect(early(seen, now), missing).toEqual([]);
});
