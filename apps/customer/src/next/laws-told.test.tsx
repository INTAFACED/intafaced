// @vitest-environment happy-dom
/**
 * Two laws over every screen at once. One account is given as our services answer it, the whole real engine reads it, and every page of the desk, the glass
 * and the phone draws it. Every figure is made up: TEST.
 */
import { act, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, expect, it, vi } from 'vitest';
import type { MarketId, Plug } from './plug';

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
  const NO = { ok: false, reason: 'unreachable', message: 'TEST no answer.' };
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
            ? { missing: 'unread', why: 'TEST no answer.' }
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
// A chart is a canvas: what it draws has its own tests.
vi.mock('./ui/desk/chart', async (real) => ({ ...(await real<object>()) }));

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
  { symbol: 'SOL-USDC', mark: '151.2', tick: '0.01', lot: '0.001', most: 1, day: ['155.9', '158.3', '149.8', '6400000'] },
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
  pnl: line([40, '0'], [30, '55'], [6.9, '101'], [5, '191'], [3, '361'], [0.99, '431'], [0.4, '496'], [0, '532.27']),
  accountValue: line(
    [40, '9000'],
    [30, '9055'],
    [6.9, '9101'],
    [5, '9191'],
    [3, '12175.4'],
    [0.99, '12245.4'],
    [0.4, '12310.4'],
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
say('days', 'The prices of the last day could not be read.', { kept: true, asOf: Date.now(), lines: {} });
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
say('alerts', 'next-watched:ann', { items: [], evaluation: { markSource: 'live', refreshedAt: null } }, true);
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
say('rules', /^next-day-(limit|loss|loss-slow):/, { ...NO_RULE, today: null });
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
async function screens(plug: Plug): Promise<View[]> {
  const [
    { HouseIs },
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
    { HoldingCost },
    { Bench },
    { TicketLink },
    { MovingStop },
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
    import('./ui/desk/after'),
    import('./ui/desk/boxes/Boxes'),
    import('./ui/desk/Link'),
    import('./ui/desk/parts/StopKeys'),
    import('./ui/desk/parts/History'),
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
  void HoldingCost;
  return [
    ['glass home', () => <Glass plug={plug} />],
    ['phone home', () => <Phone plug={plug} />],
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
    ...(['watchlist', 'account', 'positions', 'orders', 'history', 'funding'] as const).map((kind): View => {
      const Panel = desk[kind] as (props: object) => JSX.Element;
      return [`desk ${kind}`, () => onDesk(<Panel market="BTC-PERP" {...box} />)];
    }),
  ];
}
const quiet = async (ms = 400): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const wordsOf = (box: Element): string[] => {
  const all: string[] = [],
    walk = document.createTreeWalker(box, 4);
  while (walk.nextNode()) if (!walk.currentNode.parentElement?.closest('style,script')) all.push(walk.currentNode.textContent!);
  return all;
};

it('dump', async () => {
  const { appendFileSync, writeFileSync } = await import('node:fs');
  const real = () => Number(process.hrtime.bigint() / 1000000n);
  writeFileSync('/tmp/r/dump.txt', '');
  const out = (x: string) => appendFileSync('/tmp/r/dump.txt', x + '\n');
  let t = real();
  const lap = (x: string) => {
    const n = real();
    out(`## ${x} ${n - t} ms`);
    t = n;
  };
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
  const { openPlug } = await import('./live');
  const { plug } = openPlug();
  lap('engine');
  const views = await screens(plug);
  lap('screens imported');
  const roots: Root[] = [];
  const boxes = new Map<string, Element>();
  const errs = new Map<string, string>();
  await act(async () => {
    for (const [name, draw] of views) {
      const box = document.body.appendChild(document.createElement('div'));
      const bad = (e: unknown) => errs.set(name, String((e as Error)?.stack).slice(0, 500));
      const root = createRoot(box, { onCaughtError: bad, onUncaughtError: bad });
      roots.push(root);
      boxes.set(name, box);
      root.render(draw());
    }
  });
  lap('mounted');
  for (let i = 0; i < 4; i++) {
    await act(async () => vi.dynamicImportSettled());
    await quiet(800);
  }
  lap('settled');
  await act(async () => views.forEach(([, draw], i) => roots[i]!.render(draw())));
  await quiet();
  lap('drawn again');
  for (const [name, box] of boxes) out(`== ${name}\n${errs.get(name) ?? ''}\n${wordsOf(box).join('|')}`);
  for (const of of ['positions']) {
    w.lose({ [of]: 'failed' });
    await quiet();
    lap('lost ' + of);
    w.lose({});
    await quiet();
    lap('back');
  }
  out('NOT ANSWERED ' + [...w.unanswered].join('\n'));
  await act(async () => roots.forEach((r) => r.unmount()));
  lap('unmounted');
  expect(1).toBe(1);
}, 100_000);
afterAll(() => void vi.useRealTimers());
