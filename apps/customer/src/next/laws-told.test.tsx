// @vitest-environment happy-dom
/**
 * Two laws over every screen at once. One account is given as our services answer it, the whole real engine reads it, and every page of the desk, the glass
 * and the phone draws it. Every figure is made up: TEST.
 */
import type { JSX, ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Draft, MarketId, Outcome, Plug } from './plug';
import type { Moment } from './ui/sheet/moment';

const w = vi.hoisted(() => {
  // The build of React that people get: it draws the same twice as fast.
  process.env.NODE_ENV = 'production';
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
  const ANN = `0x${'a1'.repeat(20)}`;
  type State = 'read' | 'loading' | 'failed';
  const stores = new Map<string, { of: string; told: Set<() => void>; now: unknown }>();
  const answers: { of: string; key: RegExp; value: unknown; bare?: true }[] = [];
  const missing = new Map<string, State>();
  const unanswered = new Set<string>();
  /** Who is signed in, with which wallet. Each has the same account. */
  const who = { user: 'ann', wallet: ANN };
  const heard = new Set<() => void>();
  const answerTo = (key: string) => {
    const asked = who.user === 'ann' ? key : key.replaceAll(who.wallet, ANN).replaceAll(`:${who.user}`, ':ann');
    return answers.find((it) => it.key.test(asked));
  };
  const toldTo = (value: unknown): unknown =>
    who.user === 'ann' || !value
      ? value
      : JSON.parse(JSON.stringify(value).replaceAll(ANN, who.wallet).replaceAll('"ann"', `"${who.user}"`));
  const NO = { ok: false, reason: 'unreachable', message: 'TEST couldn’t be read.' };
  /** One read under one key. Each state is one object for as long as it stands, as in the real one. */
  const at = (key: string, polled = false) => {
    let one = stores.get(key);
    if (!one) stores.set(key, (one = { of: answerTo(key)?.of ?? '', told: new Set(), now: null }));
    const mine = one;
    const make = () => {
      const found = answerTo(key);
      if (!found) unanswered.add(key);
      const how = found ? (missing.get(found.of) ?? missing.get('*') ?? 'read') : 'loading';
      const asOf = new Date(Date.now()).toISOString();
      if (polled)
        return how === 'read'
          ? { value: toldTo(found!.value), at: Date.now() }
          : how === 'failed'
            ? { missing: 'unread', why: 'TEST couldn’t be read.' }
            : { missing: 'loading' };
      if (how === 'read')
        return {
          data: found!.bare ? toldTo(found!.value) : { value: toldTo(found!.value), asOf, slippageCapBps: { known: true, value: '50' } },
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
      const found = answerTo(key);
      if (!found) unanswered.add(key);
      if (!found || (missing.get(found.of) ?? missing.get('*') ?? 'read') !== 'read') return NO;
      return {
        ok: true,
        data: { value: toldTo(found.value), asOf: new Date(Date.now()).toISOString(), slippageCapBps: { known: true, value: '50' } },
      };
    },
    at,
    who,
    heard,
    /** Somebody else signs in, of whom nothing was read yet. */
    enter(user: string, wallet: string) {
      Object.assign(who, { user, wallet });
      for (const tell of [...heard]) tell();
    },
    /** Another answer to what these keys ask, from now on. */
    tell(key: string, value: unknown) {
      const one = answers.find((it) => it.key.test(key))!;
      one.value = value;
      for (const [asked, it] of stores)
        if (answerTo(asked) === one) {
          it.now = null;
          for (const tell of [...it.told]) tell();
        }
    },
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
  const stateOf = (userId: string) => ({ session: { userId, accessToken: 'TEST' }, restoring: false, restoreFailed: false });
  let now = stateOf('ann');
  const pageSession = {
    getState: () => (now = now.session.userId === w.who.user ? now : stateOf(w.who.user)),
    subscribe: (tell: () => void) => (w.heard.add(tell), () => void w.heard.delete(tell)),
    commit: () => undefined,
    retryRestore: () => undefined,
  };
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
/** The person's own limits, which a form asks our service for. */
vi.mock('../features/session/session-api', async (real) => {
  const { sessionApi, ...rest } = await real<{ sessionApi(...of: unknown[]): { call(...of: unknown[]): unknown } }>();
  const RULES: Record<string, string> = {
    'dailyLoss.get': 'next-day-limit:TEST',
    'coolDown.get': 'next-pause:TEST',
    'tradeLimit.get': 'next-trade-count:TEST',
  };
  return {
    ...rest,
    sessionApi: (...of: unknown[]) => {
      const api = sessionApi(...of);
      const call = async (record: { path: string }, ...more: unknown[]) => {
        const key = RULES[record.path];
        if (!key) return api.call(record, ...more);
        const one = await w.ask(key);
        return 'data' in one ? { ok: true, data: one.data!.value } : one;
      };
      return Object.assign(Object.create(api) as object, { call });
    },
  };
});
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
vi.mock('react/jsx-dev-runtime', async () => {
  const { Fragment, jsx, jsxs } = await import('react/jsx-runtime');
  return { Fragment, jsxDEV: (of: never, props: never, key: never, many: boolean) => (many ? jsxs : jsx)(of, props, key) };
});
/** Does it, and waits until React has drawn what came of it. */
const act = async (work: () => unknown): Promise<void> => {
  await work();
  for (let i = 0; i < 8; i++) await new Promise((done) => void setImmediate(done));
};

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
const filled = (list: readonly Fill[]) =>
  list.map(([fillId, symbol, side, price, amount, minutes, realisedPnl, positionBefore, venueFee]) => ({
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
const fills = filled([
  ['f1', 'SOL-PERP', 'sell', '149.2', '23', 300, null, '0', '1.54'],
  ['f2', 'BTC-PERP', 'buy', '48700', '0.17', 900, null, '0', '3.73'],
  ['f3', 'ETH-PERP', 'sell', '3190.5', '1.4', 1500, '87.92', '1.4', '2.01'],
  ['f4', 'ETH-PERP', 'buy', '3127.7', '1.4', 2100, null, '0', '1.97'],
  ['f5', 'BTC-PERP', 'buy', '47010', '0.11', 3300, '-61.6', '-0.11', '2.33'],
  ['f7', 'SOL-USDC', 'buy', '140', '6.25', 3600, null, '0', '0.6'],
  ['f6', 'BTC-PERP', 'sell', '46450', '0.11', 4000, null, '0', '2.29'],
]);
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
  builder: { address: `0x${'cc'.repeat(20)}`, feeBps: '1' },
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
say(
  'trades',
  `next-placed:${ME}`,
  [
    [exit('o-stop', 'stop_loss', '47100'), 880],
    [exit('o-target', 'take_profit', '55500'), 870],
    [order('o-lim', 'ETH-PERP', 'buy', 'limit', '2911.6', '0.83'), 95],
    [
      order('p-1', 'BTC-PERP', 'buy', 'limit', '48700', '0.17', {
        status: 'filled',
        filled: '0.17',
        remaining: '0',
        averagePrice: '48700',
      }),
      905,
    ],
    [
      order('p-2', 'SOL-PERP', 'sell', 'limit', '162.5', '11', { status: 'canceled', filled: '4', remaining: '7', averagePrice: '162.5' }),
      400,
    ],
  ].map(([one, minutes]) => ({ order: one, placedAt: ago(minutes as number) })),
);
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
const FEE = { makerFeeBps: yes('1.5'), takerFeeBps: yes('4.5') };
const FEES = {
  account: {
    tierName: 'TEST',
    volume: yes('48000'),
    spot: { makerFeeBps: yes('4'), takerFeeBps: yes('7') },
    perpetual: FEE,
    tierUpdatedAt: null,
  },
  schedule: {
    tiers: [{ name: 'TEST', fromVolume: '0', spot: { makerFeeBps: yes('4'), takerFeeBps: yes('7') }, perpetual: FEE }],
    volumeAsset: 'USDC',
    volumeDays: 14,
  },
};
say('fees', 'ask:fees', FEES);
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
say('fees', [`next-builder-fee:${ME}`, 'ask:fee'], '1');
say('fees', `next-fee-tier:${ME}`, FEES);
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
say(
  'rules',
  /^next-day-(limit|loss|loss-slow):/,
  {
    ...NO_RULE,
    active: { limit: '500', mode: 'blocking' },
    today: { loss: '118.4', since: ago(754), asOf: ago(0), resetsAt: ago(-686), reached: false, reachedAt: null },
  },
  true,
);
say('rules', /^next-pause:/, { ...NO_RULE, cooling: null, held: null }, true);
say(
  'rules',
  /^next-trade-count:/,
  {
    ...NO_RULE,
    active: { perHour: 6, perDay: 14, mode: 'advisory' },
    countsFrom: null,
    counted: { hour: { count: 2, clearsAt: ago(-41) }, day: { count: 5, resetsAt: ago(-686) } },
  },
  true,
);
say('worth', /^next-share:/, `p${'f'.repeat(22)}`);
say('deal', /^next-own-actions:/, { venueId: 'v', actions: [], more: false, asOf: ago(0) });
/** Two trades of others behind a link: one stands in a record, the other is only what its link says. */
const THEIRS = (
  [
    [`p${'e'.repeat(22)}`, 'ETH-PERP', 'long', '3126.5', '3025', '3420'],
    ['i1~BTC-PERP~short~50310~-~46000', 'BTC-PERP', 'short', '50310', null, '46000'],
  ] as const
).map(([code, market, side, entry, stop, target]) => {
  const since = stop ? { added: '0.4', closed: null, at: ago(30) } : null;
  const rest = { openedAt: ago(300), closedAt: null, size: '2.25', exit: null, result: null, afterFees: false, since };
  return [code, { market, side, entry, ...rest, stop: stop && { price: stop, part: null, late: false }, target }] as const;
});
for (const [code, trade] of THEIRS)
  say('markets', new RegExp(`^next-shared:.*:${code}$`), { is: 'trade', trade, own: false, owner: null, gotOut: false });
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

/** The same person one bad hour later: BTC fell to its auto-sell, SOL was turned round; now a long without auto-sell loses, and one that wins is covered for a part. The day's limit is passed. */
function badHour(): void {
  const of = (list: string) => `${list}:${ME}`;
  const summary = {
    hasPlacedOrder: true,
    asset: 'USDC',
    equity: '11801',
    free: '7432.1',
    usedMargin: '1650.56',
    maintenanceMargin: '232.31',
    marginRatio: yes('0.0235'),
    withdrawable: '7000.55',
    whole: yes('11801'),
    crossAvailable: yes('7432.1'),
    cross: {
      state: 'healthy',
      equity: '11801',
      maintenanceMargin: '118.84',
      marginRatio: yes('0.012'),
      liquidationEquity: '118.84',
      rule: 'TEST',
    },
    marginMode: 'cross',
  };
  w.tell('ask:summary', summary);
  w.tell('ask:balances', [
    { asset: 'USDC', free: '7432.1', locked: '4368.9', total: '11801' },
    { asset: 'SOL', free: '6.25', locked: '0', total: '6.25' },
  ]);
  w.tell('ask:positions', [
    {
      symbol: 'ETH-PERP',
      side: 'long',
      size: '1.9',
      entryPrice: '3301.5',
      markPrice: '3127.4',
      value: '5942.06',
      unrealisedPnl: '-330.79',
      marginMode: 'cross',
      margin: '742.76',
      leverageBps: 80_000,
      liquidationPrice: yes('2790.55'),
      maintenanceMargin: yes('118.84'),
    },
    {
      symbol: 'SOL-PERP',
      side: 'long',
      size: '30',
      entryPrice: '140.25',
      markPrice: '151.3',
      value: '4539',
      unrealisedPnl: '331.5',
      marginMode: 'isolated',
      margin: '907.8',
      leverageBps: 50_000,
      liquidationPrice: yes('118.4'),
      maintenanceMargin: yes('113.47'),
    },
  ]);
  const partStop = { price: '144.2', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null };
  w.tell('ask:orders', [
    order('b-stop', 'SOL-PERP', 'sell', 'market', '144.2', '12', { reduceOnly: true, trigger: partStop }),
    order('b-buy', 'BTC-PERP', 'buy', 'limit', '47800', '0.05'),
    order('b-more', 'ETH-PERP', 'buy', 'limit', '2951.3', '0.6'),
    order('b-coin', 'SOL-USDC', 'buy', 'limit', '141.7', '2.35'),
    order('b-sell', 'ETH-PERP', 'sell', 'limit', '3310', '1.9', { reduceOnly: true, filled: '0.4', remaining: '1.5' }),
  ]);
  const worth = {
    asset: 'USDC',
    pnl: yes([...history.pnl.value.slice(0, -1), { at: ago(0), value: '-12.4' }]),
    accountValue: yes([...history.accountValue.value.slice(0, -1), { at: ago(0), value: '11801' }]),
  };
  for (const range of ['day', 'week', 'month', 'all']) w.tell(`perps-account-history:${ME}:${range}`, { range, ...worth });
  const out = { asset: 'USDC', destination: ME, fee: yes('0'), networkFee: yes('1') };
  w.tell(of('next-withdrawals'), [
    { ...out, nonce: '7', amount: '61.5', askedAt: ago(69), status: 'done', arrivedAt: ago(61), txHash: '0x71' },
    { ...out, nonce: '8', amount: '88.8', askedAt: ago(33), status: 'failed' },
    { ...out, nonce: '9', amount: '147.25', askedAt: ago(4), status: 'pending', destination: `0x${'b2'.repeat(20)}` },
  ]);
  const lands = { asset: 'USDC', confirmations: 3, required: 10 };
  w.tell(of('next-deposits'), [
    { ...lands, txHash: '0x81', depositRef: 'd1', amount: '73.4', status: 'confirming', seenAt: ago(2), arrivesAt: ago(-3) },
    { ...lands, txHash: '0x82', depositRef: 'd2', amount: '3.2', status: 'not_credited', seenAt: ago(90) },
  ]);
  const made = [
    ...filled([
      ['g4', 'SOL-PERP', 'buy', '140.25', '30', 20, null, '0', '1.89'],
      ['g3', 'SOL-PERP', 'buy', '151.3', '23', 30, '-48.3', '-23', '1.57'],
      ['g2', 'ETH-PERP', 'buy', '3301.5', '1.9', 40, null, '0', '2.82'],
      ['g1', 'BTC-PERP', 'sell', '47100', '0.17', 50, '-272', '0.17', '3.6'],
    ]),
    ...fills,
    // Long before: 22 that ended, so that there is something to say of how they trade.
    ...filled(
      Array.from({ length: 22 }, (_, i): Fill[] => {
        const [size, from, by] = [i % 3 === 1 ? '3.5' : '1.5', 2400 + 17 * i, i % 3 ? 21 + i : -34 - 2 * i],
          at = (45 + i) * DAY + i * 37;
        return [
          [`h${i}b`, 'ETH-PERP', 'sell', String(from + by), size, at, String(Number(size) * by), size, '1.1'],
          [`h${i}a`, 'ETH-PERP', 'buy', String(from), size, at + 40 + 25 * i, null, '0', '1.1'],
        ];
      }).flat(),
    ),
  ];
  w.tell('ask:fills', made);
  w.tell(of('next-fills-all'), made);
  const plan = (percent: number) => ({ do: 'close', symbol: 'ETH-PERP', side: 'long', percent });
  w.tell('next-watched:ann', {
    items: [
      {
        ...watched('b1', 'ETH-PERP', 'below', '3000', {
          sentence: 'if eth falls to 3000, close it',
          frame: null,
          plan: plan(100),
          held: '1.9',
          unread: { from: ago(80), to: ago(55) },
        }),
        status: 'expired',
        expiresAt: ago(6),
      },
      watched('b2', 'ETH-PERP', 'below', '3150', {
        sentence: 'if eth falls to 3150, close a quarter',
        frame: null,
        plan: plan(25),
        held: '1.9',
        fired: { at: ago(12), price: '3149.2' },
      }),
      { ...watched('b3', 'SOL-PERP', 'above', '149.5', null), status: 'fired', firedAt: ago(50), lastFiredAt: ago(50) },
    ],
    evaluation: { markSource: 'live', refreshedAt: null },
  });
  w.tell('next-day-limit:TEST', {
    ...NO_RULE,
    active: { limit: '500', mode: 'blocking' },
    today: { loss: '544.67', since: ago(754), asOf: ago(0), resetsAt: ago(-686), reached: true, reachedAt: ago(40) },
  });
}

const EMPTY = ['ask:positions', 'ask:orders', 'ask:fills', 'ask:funding', 'next-watched:ann'];
/** All of the lists about money, as they are of somebody who never did anything. */
function nothingYet(): void {
  const of = (list: string) => `${list}:${ME}`;
  for (const key of EMPTY)
    w.tell(key, key === 'next-watched:ann' ? { items: [], evaluation: { markSource: 'live', refreshedAt: null } } : []);
  for (const list of [
    'next-fills-all',
    'next-funding-all',
    'next-placed',
    'next-arrivals',
    'next-withdrawals',
    'next-deposits',
    'next-vaults',
  ])
    w.tell(of(list), []);
  w.tell(of('next-coin-stops'), []);
  w.tell('next-wallet:', { ok: true, unread: [], rows: [] });
  w.tell('ask:fees', FEES);
  w.tell('next-day-limit:TEST', { ...NO_RULE, today: null });
  has('0', '0', '0', [
    [40, '0'],
    [0, '0'],
  ]);
}
/** What lies in the trading account when nothing of it lies apart. */
function has(equity: string, used: string, made: string, worth: [number, string][]): void {
  const free = String(+(Number(equity) - Number(used)).toFixed(2)),
    keeps = String(+(Number(used) / 40).toFixed(2));
  const cross = { state: 'healthy', equity, maintenanceMargin: keeps, marginRatio: yes('0.005'), liquidationEquity: keeps, rule: 'TEST' };
  w.tell('ask:summary', {
    hasPlacedOrder: Number(equity) > 0,
    asset: 'USDC',
    equity,
    free,
    usedMargin: used,
    maintenanceMargin: keeps,
    marginRatio: yes('0.005'),
    withdrawable: free,
    whole: yes(equity),
    crossAvailable: yes(free),
    cross,
    marginMode: 'cross',
  });
  w.tell('ask:balances', [{ asset: 'USDC', free, locked: used, total: equity }]);
  for (const range of ['day', 'week', 'month', 'all'])
    w.tell(`perps-account-history:${ME}:${range}`, {
      range,
      asset: 'USDC',
      pnl: line([worth[0]![0], '0'], [2, String(Number(made) / 2)], [0, made]),
      accountValue: line(...worth),
    });
}
/** Somebody calm: dollars, one trade at 1× without an auto-sell, an order that is filled for a part, and three trades that ended. */
function calm(): void {
  const of = (list: string) => `${list}:${ME}`;
  nothingYet();
  has('5261.4', '1005', '-38.6', [
    [40, '5300'],
    [6, '5310.5'],
    [2, '5247.2'],
    [0, '5261.4'],
  ]);
  w.tell('next-wallet:', { ok: true, unread: [], rows: [{ symbol: 'USDC', token: UP.deposit.token, amount: '250.75' }] });
  w.tell('ask:positions', [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.02',
      entryPrice: '49800',
      markPrice: '50250',
      value: '1005',
      unrealisedPnl: '9',
      marginMode: 'cross',
      margin: '1005',
      leverageBps: 10_000,
      liquidationPrice: NOT,
      maintenanceMargin: yes('12.56'),
    },
  ]);
  const part = { filled: '0.01', remaining: '0.02', averagePrice: '49050' };
  w.tell('ask:orders', [order('c-part', 'BTC-PERP', 'buy', 'limit', '49050', '0.03', part)]);
  const made = filled([
    ['c7', 'BTC-PERP', 'buy', '49050', '0.01', 60, null, '0.01', '0.22'],
    ['c6', 'BTC-PERP', 'buy', '50550', '0.01', 900, null, '0', '0.23'],
    ['c5', 'SOL-PERP', 'buy', '152.4', '12', 8000, '-40.8', '-12', '0.82'],
    ['c4', 'SOL-PERP', 'sell', '149', '12', 8400, null, '0', '0.8'],
    ['c3', 'ETH-PERP', 'sell', '3088', '0.5', 26 * DAY, '19', '0.5', '0.69'],
    ['c2', 'ETH-PERP', 'buy', '3050', '0.5', 27 * DAY, null, '0', '0.69'],
  ]);
  w.tell('ask:fills', made);
  w.tell(of('next-fills-all'), made);
  const trigger = { price: '152.2', source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: ago(8000), failure: null };
  const all = { status: 'filled', remaining: '0' };
  w.tell(
    of('next-placed'),
    (
      [
        [order('c-part', 'BTC-PERP', 'buy', 'limit', '49050', '0.03', part), 70],
        [
          order('c-stop', 'SOL-PERP', 'buy', 'market', '152.2', '12', {
            ...all,
            filled: '12',
            averagePrice: '152.4',
            reduceOnly: true,
            trigger,
          }),
          8390,
        ],
        [
          order('c-cut', 'ETH-PERP', 'buy', 'limit', '3050', '0.8', {
            status: 'canceled',
            filled: '0.5',
            remaining: '0.3',
            averagePrice: '3050',
          }),
          27 * DAY,
        ],
      ] as const
    ).map(([one, minutes]) => ({ order: one, placedAt: ago(minutes) })),
  );
  const out = { asset: 'USDC', fee: yes('0'), networkFee: yes('1'), status: 'done' };
  w.tell(of('next-withdrawals'), [
    { ...out, nonce: '3', amount: '42.5', destination: `0x${'b2'.repeat(20)}`, askedAt: ago(3000), arrivedAt: ago(2990), txHash: '0x73' },
  ]);
  w.tell('next-day-limit:TEST', {
    ...NO_RULE,
    active: { limit: '25', mode: 'advisory' },
    today: { loss: '31.45', since: ago(754), asOf: ago(0), resetsAt: ago(-686), reached: true, reachedAt: ago(40) },
  });
}

/** Then the services answer, and say that a part of it isn't known. */
function withGaps(): void {
  const known = (key: string) => w.answers.find((it) => it.key.test(key))!.value;
  const { withdrawable: _, ...summary } = known('ask:summary') as { withdrawable: string };
  w.tell('ask:summary', { ...summary, withdrawable: null, whole: NOT, marginRatio: NOT, crossAvailable: NOT });
  w.tell(
    'ask:positions',
    (known('ask:positions') as object[]).map((one, i) => (i ? one : { ...one, liquidationPrice: NOT, maintenanceMargin: NOT })),
  );
  w.tell('ask:fills', (known('ask:fills') as object[]).slice(0, 3));
  w.tell('ask:fees', { account: null, schedule: { tiers: [], volumeAsset: 'USDC', volumeDays: 14 } });
  w.tell('next-day-limit:TEST', { ...NO_RULE, active: { limit: '500', mode: 'blocking' }, today: null });
}

// ---------------------------------------------------------------- the screens

const nothing = (): undefined => undefined;
type View = readonly [name: string, draw: () => JSX.Element];
async function screens(plug: Plug) {
  const [
    { ColIs, HouseIs, useAsset },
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
    { Pin },
    { Story },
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
    import('./ui/phone/pin'),
    import('./ui/glass/activity-story'),
  ]);
  const pages = [
    { k: 'worth' },
    { k: 'taken' },
    { k: 'trades' },
    { k: 'place', where: 'trading' },
    { k: 'place', where: 'wallet' },
    { k: 'next' },
    { k: 'away' },
    { k: 'coin', id: 'BTC' },
    { k: 'coin', id: 'SOL' },
    { k: 'coin', id: 'ETH' },
    { k: 'order', id: 'o-lim' },
    { k: 'order', id: 'p-2' },
    { k: 'order', id: 'c-part' },
    { k: 'order', id: 'c-cut' },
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
            <review.EditMargin r={r as never} />
            <review.Edit item={r as never} />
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
            <DepthCost m={m} />
            <strip.Strip m={m} />
            <price.PriceStudy m={m} point={{ x: 0, y: 0, price: id === 'BTC-PERP' ? '47900' : '3010' }} />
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
    [
      'a ticket and its stops',
      () => (
        <>
          <desk.ticket market="ETH-PERP" {...box} />
          <take.FirstSteps orders={false} />
        </>
      ),
    ],
    ['price ranges', () => <take.FirstSteps orders />],
    ['price ranges of a guest', () => <take.FirstSteps orders guest />],
    ...THEIRS.map(([code, trade]): [string, () => JSX.Element | null] => [
      `shared ${trade.market}`,
      () => <shared.SharedTrade raw={`${location.origin}/home#take=${code}`} />,
    ]),
    ...['what did i pay in fees', 'am i safe', 'what happened while i was away', 'my win rate', 'how much funding did i pay this week'].map(
      (text): [string, () => JSX.Element] => [`answer ${text}`, () => <answer.Answer text={text} clear={nothing} />],
    ),
  ];
  const [after, { WouldIs, Would }, forms, last, peek, { ReadSum }, take2, { EndsFoot, DraftSum, MoneySum, WhatSum }] = await Promise.all([
    import('./ui/desk/after/Line'),
    import('./ui/glass/would'),
    import('./ui/phone/forms'),
    import('./ui/desk/parts/LastVisit'),
    import('./ui/desk/parts/MarketPeek'),
    import('./ui/glass/read-told'),
    import('./ui/desk/parts/TakeOver'),
    import('./ui/glass/sums'),
  ]);
  const [review, moved, strip, { DepthCost }] = await Promise.all([
    import('./ui/desk/Review'),
    import('./ui/desk/Moved'),
    import('./ui/desk/parts/Markets'),
    import('./ui/desk/parts/DepthCost'),
  ]);
  const drafts: [string, Draft][] = [
    ['close half', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' }],
    ['close, stop to entry', { do: 'close', market: 'SOL-PERP', share: '0.25', kind: 'market', stopTo: '150' }],
    ['close at a price', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'limit', price: '51000' }],
    ['close all', { do: 'close all' }],
    ['flip', { do: 'flip', market: 'SOL-PERP' }],
    ['protect', { do: 'protect', market: 'SOL-PERP', stop: '158', target: '140' }],
    ['no stop', { do: 'protect', market: 'BTC-PERP', stop: 'none', target: 'keep' }],
    [
      'open',
      {
        do: 'open',
        market: 'ETH-PERP',
        side: 'long',
        kind: 'market',
        size: { in: 'quote', amount: '700' },
        leverage: '4',
        stop: '3010',
        target: '3400',
      },
    ],
    [
      'open without a stop',
      {
        do: 'open',
        market: 'ETH-PERP',
        side: 'short',
        kind: 'limit',
        price: '3200',
        size: { in: 'base', amount: '0.4' },
        leverage: '8',
        stop: 'none',
        target: 'none',
      },
    ],
    [
      'add',
      {
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        kind: 'market',
        size: { in: 'quote', amount: '1500' },
        stop: 'none',
        target: 'none',
        cover: 'yes',
      },
    ],
    [
      'buy a coin',
      { do: 'open', market: 'SOL-USDC', side: 'long', kind: 'market', size: { in: 'quote', amount: '300' }, stop: 'none', target: 'none' },
    ],
    [
      'ladder',
      {
        do: 'ladder',
        market: 'ETH-PERP',
        side: 'long',
        size: { in: 'quote', amount: '900' },
        from: '2900',
        to: '3050',
        count: 3,
        leverage: '4',
        stop: '2800',
        target: 'none',
      },
    ],
    ['more margin', { do: 'margin', market: 'SOL-PERP', change: 'add', amount: '50' }],
    ['cancel', { do: 'cancel', orders: ['o-lim'] }],
    ['change', { do: 'change order', orderId: 'o-lim', price: '2950' }],
  ];
  const wouldBe = (inside: ReactNode) =>
    inHouse(
      <WouldIs.Provider value={new Would()}>
        <GlassHome under={false} dock={null} />
        {inside}
      </WouldIs.Provider>,
    );
  const Last = () => {
    const p = core.useFeed(plug.positions) as { value?: never },
      o = core.useFeed(plug.orders) as { value?: never };
    return (
      <>
        {p.value ? <last.LastPositions rows={p.value} /> : null}
        {o.value ? <last.LastOrders rows={o.value} /> : null}
      </>
    );
  };
  /** The orders that wait, and what one would do while it is typed. */
  const Waits = () => {
    core.useFeed(plug.positions);
    const all = waits.useWaits(),
      typed = plug.waits?.look('close half my BTC if it falls to 47000', 'BTC-PERP');
    return (
      <>
        <table>
          <tbody>
            {all.map((it) => (
              <waits.WaitRow key={it.id} wait={it} />
            ))}
          </tbody>
        </table>
        {typed ? <waits.WaitCard look={typed} /> : null}
        {all.map((it) => (it.happened ? <waits.Ready key={it.id} wait={it} more={0} /> : null))}
      </>
    );
  };
  // The desk's review reads once, as it opens.
  let drawn = 0;
  const Sheet = ({ page }: { page: Parameters<typeof PageOf>[0]['page'] }) => (
    <SheetIs
      sheet={{ id: 1, page: page as never, out: false, line: null }}
      at={0}
      z={1}
      next={null}
      from={null}
      top
      close={nothing}
      stay={() => true}
      gone={nothing}
      under={() => null}
    />
  );
  const filled = { result: 'accepted', filled: '0', price: null, orders: [], protected: true } as const;
  const parts = [
    { market: 'BTC-PERP', words: 'BTC closed: 0.17 at 50,249', state: 'done', filled: '0.17', result: '258.51' },
    { market: 'SOL-PERP', words: 'SOL isn’t closed', state: 'refused' },
  ] as const;
  const outs: [string, Draft, Outcome][] = [
    ['close half', drafts[0]![1], { ...filled, filled: '0.085', price: '50250', orders: ['f1'], left: { side: 'long', size: '0.085' } }],
    ['close all', { do: 'close all' }, { ...filled, filled: '0.17', price: '50249', parts, earned: '258.51' }],
    ['protect', drafts[5]![1], filled],
    ['open', drafts[7]![1], { ...filled, filled: '0.15', price: '3127.5', orders: ['o-new'], protected: false }],
    ['buy a coin', drafts[10]![1], { ...filled, filled: '1.98', price: '151.22', orders: ['f7'] }],
    ['margin', drafts[12]![1], filled],
    ['cancel', { do: 'cancel', orders: ['o-lim'] }, filled],
  ];
  /** Lines of Activity that no trade made, however many there are of them. */
  type OneLine = Parameters<typeof Story>[0]['of'][number];
  const Lines = ({ draw, what = 'money' }: { draw(line: OneLine): JSX.Element; what?: 'money' | 'trades' }) => {
    const all = (core.useFeed(plug.money!.activity({ what }) as never) as { value?: { lines: readonly OneLine[] } }).value;
    return (
      <>
        {all?.lines.slice(0, 3).map((one) => (
          <div key={one.id}>{draw(one)}</div>
        ))}
      </>
    );
  };
  /** The same with the trade it belongs to, of those that ended. */
  const Told = ({ line }: { line: OneLine }) => {
    const all = (core.useFeed(plug.trades as never) as { value?: readonly { id: string; closedAt: number | null }[] }).value;
    return <Story of={[line]} trade={all?.find((it) => it.id === line.trade && it.closedAt) as never} />;
  };
  const views: View[] = [
    ['phone pin', () => inHouse(<Pin room="home" up={nothing} />)],
    ['glass lines', () => onDesk(inHouse(<Lines draw={({ id }) => <Stage {...room} trail={[{ k: 'line', id }]} />} />))],
    ['column lines', () => onDesk(inHouse(<Lines draw={({ id }) => <PageOf page={{ k: 'line', id }} />} />))],
    ['glass stories', () => onDesk(inHouse(<Lines draw={(one) => <Told line={one} />} />))],
    ['glass stories of trades', () => onDesk(inHouse(<Lines what="trades" draw={(one) => <Told line={one} />} />))],
    ...drafts.map(([name, draft], i): View => [
      `glass if ${name}`,
      () =>
        i % 5
          ? inHouse(
              <>
                <DraftSum draft={draft} />
                <EndsFoot draft={draft} />
              </>,
            )
          : wouldBe(
              <>
                <DraftSum draft={draft} />
                <EndsFoot draft={draft} />
              </>,
            ),
    ]),
    ...[-0.1, 0.12].map((move): View => [`glass if ${move}`, () => inHouse(<WhatSum move={move} />)]),
    [
      'glass if sent',
      () =>
        wouldBe(
          <MoneySum
            page={{ k: 'suremoney', draft: { do: 'send', asset: 'USDC', amount: '120', from: 'wallet', to: `0x${'b2'.repeat(20)}` } }}
          />,
        ),
    ],
    [
      'glass if moved',
      () =>
        inHouse(<MoneySum page={{ k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '250', from: 'trading', to: 'wallet' } }} />),
    ],
    ['glass if sold', () => inHouse(<MoneySum page={{ k: 'suresell', ask: { asset: 'ETH', amount: '0.02' } }} />)],
    ...(
      [
        { k: 'activity' },
        {
          k: 'sold',
          asset: 'ETH',
          amount: '0.02',
          price: '3127.3',
          gets: '62.51',
          fee: '0.03',
          left: '0.0121',
          dollars: '779.68',
          at: Date.now(),
        },
        { k: 'lost', market: 'BTC-PERP', since: Date.now() - MINUTE, words: 'TEST words' },
        {
          k: 'done',
          draft: drafts[0]![1],
          out: { result: 'accepted', filled: '0.085', price: '50250', orders: ['f1'], protected: false },
          words: 'TEST words',
        },
        { k: 'done', draft: drafts[5]![1], out: { result: 'accepted', filled: '0', price: null, orders: [], protected: true }, words: '' },
      ] as Parameters<typeof PageOf>[0]['page'][]
    ).map((page, i): View => [`column room ${page.k} ${i}`, () => inHouse(<PageOf page={page} />)]),
    ...drafts.flatMap(([name, draft]): View[] => [
      [`glass sure ${name}`, () => inHouse(<Stage {...room} trail={[{ k: 'sure', draft }]} />)],
      [`phone sure ${name}`, () => inHouse(<Sheet page={{ k: 'sure', draft }} />)],
      [`desk sure ${name}`, () => onDesk(<review.Review key={(drawn += 1)} draft={draft} close={nothing} accepted={nothing} />)],
    ]),
    ...outs.flatMap(([name, draft, out]): View[] =>
      ([{ k: 'done', draft, out, words: 'TEST words' }] as Parameters<typeof PageOf>[0]['page'][]).flatMap((page): View[] => [
        [`glass done ${name}`, () => inHouse(<Stage {...room} trail={[page]} />)],
        [`phone done ${name}`, () => inHouse(<Sheet page={page} />)],
      ]),
    ),
    ['desk moved', () => onDesk(<moved.Moved out={{ ...filled, parts }} close={nothing} />)],
    ['desk day left', () => onDesk(<moved.LeftToday />)],
    ['desk waits', () => onDesk(<Waits />)],
    [
      'desk after',
      () =>
        onDesk(
          <>
            <after.AfterLine kind="positions" head />
            <after.AfterLine kind="positions" />
          </>,
        ),
    ],
    ['glass read', () => inHouse(<ReadSum />)],
    ['phone close BTC', () => inHouse(<forms.CloseForm id="BTC" market="BTC-PERP" share="0.5" at={0} />)],
    ['phone close SOL', () => inHouse(<forms.CloseForm id="SOL" market="SOL-PERP" at={0} />)],
    ['phone sell ETH', () => inHouse(<forms.SellForm id="ETH" at={0} />)],
    ['phone sell SOL', () => inHouse(<forms.SellForm id="SOL" at={0} />)],
    ['desk last', () => onDesk(<Last />)],
    ['desk guest', () => onDesk(<take2.GuestAccount />)],
    ...(['BTC-PERP', 'ETH-PERP'] as const).map((id): View => [
      `desk peek ${id}`,
      () => onDesk(<peek.MarketPeek id={id} x={0} y={0} root={document.body} />),
    ]),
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
    ...pages.flatMap((page): View[] => [
      [`glass ${nameOf(page)}`, () => inHouse(<Stage {...room} trail={[page]} />)],
      [`phone ${nameOf(page)}`, () => inHouse(<Sheet page={page} />)],
      [
        `column ${nameOf(page)}`,
        () =>
          inHouse(
            <ColIs.Provider value={{ lane: 'home', at: 0, pick: null, span: 1, rows: 90, next: null, from: null }}>
              <PageOf page={page} />
            </ColIs.Provider>,
          ),
      ],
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
  'how much btc do i own',
  'how much doge do i have',
  'what did i pay for doge',
  'where is my eth liquidated',
  'how much funding did i pay on btc',
  'how much funding does my btc cost a day',
  'fees on btc',
  'what did i make on eth this week',
  'what did i make on sol',
  'what did i make on btc this month',
  'my best trade this month',
  'my worst trade last month',
  'price alerts',
  'what did my btc cost me so far',
  'how much can my btc lose',
  'how much can my sol lose',
  'how much can my eth lose',
  'which trades lose money',
  'which trades win',
  'when did i buy sol',
  'how did sol move today',
  'did btc or eth do better',
  'what if btc rises 5%',
  'what if sol hits 130',
  'what if eth hits 2900',
  'what if eth goes to zero',
  'what if sol falls 20%',
  'my biggest trade',
  'my fees last month',
  'what did i make on friday',
  'how much did i make on monday',
  'how many trades did i win',
  'how much is on its way',
  'how much is in my wallet',
  'where are my dollars',
  'how much margin do i use',
  'how much is free',
  'my total',
  'how much did i have a week ago',
  'how much did i have yesterday',
  'my balance on 14 december',
  'how much usdc do i have',
  'how much usdc is in my wallet',
  'how much funding do i pay a day',
  'which funding do i pay on sol',
  'my biggest coin',
  'how am i trading',
  'what did i make on eth',
  'how much eth did i buy',
  'what if everything falls 25%',
  'what if btc falls 60%',
  'my trades',
  'my coins',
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
/** What one line of text says. The same lines come back in every state. */
const parsed = new Map<string, { readonly rest: string; readonly own: boolean; readonly figures: string | null }>();
const parse = (line: string) => {
  let it = parsed.get(line);
  if (!it) {
    const rest = masked(line),
      figures = line.replace(CLOCK, '~').match(FIGURE);
    it = { rest, own: /[A-Za-z]/.test(rest), figures: figures?.some((one) => MONEY.test(one)) ? figures.join(' ') : null };
    parsed.set(line, it);
  }
  return it;
};
function readFrom(box: Element) {
  const said: Said[] = [],
    lines: string[] = [];
  let words = '',
    texts: string[] = [],
    cell: Element | null = null;
  const take = (all: readonly string[], under: string | null): void => {
    for (const line of joined(all).map(plain).filter(Boolean)) {
      const { rest, own, figures } = parse(line);
      lines.push(line);
      if (own && !under) words = rest;
      if (figures) said.push({ words: (under ?? (own ? rest : words)).slice(0, 70), figures });
    }
  };
  const flush = (): void => {
    const row = cell?.closest('tr'),
      head = row && cell?.closest('table')?.querySelectorAll('thead th')[[...row.children].indexOf(cell!)]?.textContent;
    take(texts, head ? `${/[A-Z]{3,}/.exec(row.textContent!)?.[0] ?? ''} · ${plain(head)}` : null);
    texts = [];
  };
  // One walk by hand: a search through the page for each kind of thing took longer than drawing it.
  const parts: [text: string, cell: Element | null][] = [];
  const walk = (at: Element, inCell: Element | null, drawn: boolean): void => {
    const input = at instanceof HTMLInputElement;
    if (input || at.hasAttribute('aria-label') || at.hasAttribute('aria-valuetext') || at.hasAttribute('title')) {
      const named = plain(['aria-label', 'aria-valuetext', 'title'].flatMap((it) => at.getAttribute(it) ?? []).join(' · '));
      const text = input && at.type !== 'range' ? `${named}: ${at.value}` : named;
      if (/\d/.test(text)) take([text], null);
    }
    const shows = drawn && !/^(style|script|svg|option)$/i.test(at.tagName);
    for (const child of at.childNodes)
      if (child.nodeType === 1) walk(child as Element, (child as Element).tagName === 'TD' ? (child as Element) : inCell, shows);
      else if (child.nodeType === 3 && shows) parts.push([child.textContent!, inCell]);
  };
  walk(box, null, true);
  words = '';
  for (const [text, inCell] of parts) {
    if (inCell !== cell) {
      flush();
      cell = inCell;
    }
    texts.push(text);
  }
  flush();
  return { said, lines };
}

// ---------------------------------------------------------------- what is true

//TABLE-BEGIN
const TRUE_NOW = `
 → $14,169 | +0.52% | $14,168.73 | +$297.50 | $14,466.23 | −$535.50 | $13,633.23 | −$145.10 | $14,023.63 | −$16.93 | $14,151.80 | +$380.53 | $14,549.25 | 123.45 | $50,250 | $151.30 | $3,127.4 | 2,911.6 | 2911.6 | 56,000 | 52,000 | 0.01 | 49,500 | $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 50,250 | 3,127.4 | 152.06 | 148.18 | 158.76 | 148.27 | 133.7 | 7011.11 | 2,971 | 136.17 | 45,225 | 154.33 | 55,500 | 166.32 | 151.31 | 3127.5 | 149.04 | 143.74 | 52,763 | 16.59 | 2,135.58 | 1.5625 | 8,542.33 | 6.25 | 3,189.9 | 8,713.35 | 51,255 | 154.22 | 1.2
 · Buy → 0.00 | 0.06 | 0.36 | 0.84 | 0.02 | 0.20
 · Distance → −7.10% | +0.70% | −12.10% | −3.30% | −16.10% | 0.00% | −2.40% | −5.10% | −17.10%
 · High → 50,250 | 50,602 | 48,592 | 46,079 | 3,127.4 | 3,149.3 | 3,024.2 | 2,867.8
 · Low → 50,250 | 49,044 | 48,190 | 47,687 | 46,682 | 44,170 | 41,657 | 42,160 | 3,127.4 | 3,052.3 | 2,999.2 | 2,967.9 | 2,905.4 | 2,749.0 | 2,592.6 | 2,623.9
 · Sell → 0.00 | 0.26 | 0.68 | 0.16
 · Size → $25.0K | $100K | $500K | $1.00M | $1.00K | $5.00K | $10.0K | $250K
# # won → 2, 1 | 1, 1 | 1, 0
# BTC → 0.085 | 0.0297 | 0.17 | $8,542.50 | 0.11 | 0.0099 | 0.00995 | $500.00 | 0.0425 | 0.70113
# BTC at # → 0.17 48,700 | 0.085 50,250 | 0.11 47,010 | −$66.22 | 0.11 46,450
# BTC at # · fee # → 0.17 48,700 $3.73 | 0.11 46,450 $2.29 | 0.11 47,010 $2.33 | −$63.93
# BTC open, # → 0.17 5× | 50,250 | +2.53%
# BTC · # → 0.0425 $2,135.58 | 0.17 $8,542.33 | 0.17 $8,713.35 | 0.00117 $59.97 | 0.00002 $1.03
# BTC, # → 0.17 $8,543 | +$263.50 | +15.9% | 0.17 $8,542.50
# ETH → 0.0121 | 0.2227 | 0.4 | 0.3026 | 0.0321 | $100.39 | +$1.97 | +2.00% | 0.159 | 1.4 | 0.0221 | 0.01 | 0.1555 | 1.0124 | 0.008025 | 0.024075 | 0.1598 | 0.0319 | 0.0313
# ETH already waiting → 0.83 | 1.0527 | 1.1326
# ETH at → 2.25 | 3,126.5
# ETH at # → 1.4 3,190.5 | 0.15 3,127.5 | +$83.94 | 1.4 3,127.7
# ETH at # · fee # → 1.4 3,127.7 $1.97 | 1.4 3,190.5 $2.01 | +$85.91
# ETH · # → 1.0161 $3,177.85 | 0.159 $497.27 | 0.8628 $2,644.40 | 0.8387 $2,570.53 | 0.0167 $51.18
# ETH, # → 0.5009 −$123.45
# SOL → 1.9731117 | 1.98 | 6.25 | $945.00 | −$28.75 | −2.95% | 11.5 | $3,479.90 | 0.6577039 | 3.3 | 11.528809 | 46.116238 | 3.28 | 47.306902 | 0.014 | 46.829974 | 0.64 | 0.66 | 312.19 | 279.91 | $42,347.58 | 0.39994
# SOL at # → 23 149.20 | 1.98 151.22 | 23 149.2 | 6.25 140
# SOL at # · fee # → 23 149.20 $1.54
# SOL held → 6.25 | +$94.50
# SOL open, # → 23 7× | 151.30 | −3.07%
# SOL you own → 6.25 | 151.20 | −2.95%
# SOL · # → 9.59 $1,467.27 | 14.79 $2,262.87 | 14.38 $2,200.14 | 0.28 $42.84
# SOL, # → 23 $3,480 | −$48.30 | −9.9% | 23 $3,479.90
# SOL, ~ → 6.25
# USDC → $717.17 | 60.5
# USDC available in trading → $6,543.21
# USDC available in your wallet → $717.17
# USDC in vaults at the exchange isn’t counted → 404.04
# a day → $1,000 | −$0.41 | +$0.50
# a usual day → 1.1× | 0.9× | 0.7×
# above now → 10.4%
# above the mark price now → 4.4% | 0.5% | 1% | 2% | 3% | 5% | 11.4% | 10.4% | 10% | 15% | 25% | 50% | 5.0%
# above the price now → 12.4% | 5% | 10% | 15% | 25% | 50% | 10.0% | 5.0%
# added → 0.4
# and # → −3.4% +2.8%
# arrived in trading → $2,814.40
# at # → 23 149.20 | −$1.54 | 0.17 48,700 | −$3.73 | 1.4 3,127.7 | −$1.97 | 1.4 3,190.5 | +$85.91 | 23 149.2 | +$83.94 | 0.11 47,010 | −$66.22 | 0.11 46,450
# at worst, if it rises # → $465.42 10.9%
# away → 3.0% | −$17.96 | 2.6% | 10.9% | 61.5% | 6.3% | 10.4% | −$18.06 | −$3.61 | −$3.08 | 98.1% | 61.1% | 100.0% | 99.2%
# below now → 6.3% | 11.6%
# below the mark price now → 1.5% | 10.0% | 5% | 10% | 15% | 25% | 50% | 5.0%
# below the price now → 7.4% | 11.6% | 2% | 3% | 5% | 8% | 12%
# came in → $2,814.40
# can come out → $16.59
# can go → $717.17 | $6,543.21
# can leave now → $7,360.77
# ended, # won → −$66.22 | +$83.94
# ended, ~ → −$66.22 | +$83.94
# fee → $1.54 | $3.73 | $1.97 | $2.29
# for one, or press on the chart → 151.20
# free → $7,011.11 | 15% | 20% | 30% | 50%
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10% | 10.0%
# if it only fills at # → −$18.15 155.87 | −$17.45 3,034.3 | −$18.14 3,221.7 | −$15.49 155.88 | −$15.51 3,222.0 | −$1,716.59 155.87 | −$1,539.10 155.87
# in fees in the last ~ → −$15.47
# in funding in the last ~ → −$0.52
# in funding this week → −$0.52
# in ~ → $71.52
# is on its way to your wallet → $60.50
# levels → 400.0 | 300.0
# lines → −$2.29 | −$64.53 | +$80.05 | −$2.90 | +$12.62
# losing trade, # together → 1 −$48.30
# of # → 0 0.83
# of # BTC → 0.085 0.17 | 0.0425 0.17
# of # SOL → 5.75 23 | 1.2 23
# of # ended between # and # → 8 10 −3.4% +2.8% | 8 10 +0.3% +6.5% | 8 10 +6.5% +7.2%
# of # filled → 0 0.83 | −5% | −2% | −1% | +1% | +2% | +5%
# of # won → +$80.05
# of equity → 0.5% | 1% | 2% | 155.54
# of everything you have → 6.7% | $945.00 | −$28.75 | −2.95% | 0.7% | $100.39 | +$1.97 | +2.00%
# of it can leave now → $7,360.77
# open → +$215.20
# open trades, # together → 2 +$215.20
# opened at # → −$10.59 151.29 | −$10.27 3,127.5 | −$10.56 3,127.3 | −$1,006.90 151.27 | +$1,600.69 150.54 | −$902.38 151.27
# times → −$0.45
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4 | 4.1 | 3.5 | 3.7 | 1.8
# to # → 46,852 51,807 | 2,915.9 3,224.3 | 141.07 155.99
# to your wallet → $60.50
# usual → 0.9× | 1.1× | 0.7×
# went into your SOL short. → $50.00
# winning trade, # together → 1 +$263.50
# → # SOL → $875.00 6.25
#, amount → 25% | 50% | 75%
#, close → 25% | 50% | 75%
#, how much can you lose? → 0.5% | 1% | 2%
#, loss at the auto-sell → 0.5% | 1% | 2% | 3%
#, put into this trade → 15% | 20% | 30% | 50%
#, worth → 25% | 50% | 75%
#, you pay → 25% | 50% | 75%
#, you sell → 25% | 50% | 75%
#d → $15.47 | −$0.52
#h change → +2.53% | +2.00%
#h high → 50,990 | +$380.35 | 158.40 | −$215.22 | 3,161.2 | +1% | 3,158.7 | +$4.31 | −$8.07 | −$5.39
#h low → 48,620 | −$22.33 | 149.90 | −$19.61 | 3,021.9 | −5% | 2,971.0 | +$24.44 | +$24.62
#h volume → $913M | $455M
% free → 10% | 25% | 50%
, # in fees → $1.00
, # of equity from now if it fills at the auto-sell. From its entry it → 4.4% $280.59
, # of equity. → 3.8%
, coin → 151.20 | −2.95%
, since you got in → +$561.00 | −$280.58 | −$248.40 | +$441.60
. At the entry limit of #: → 3,143.1 | +$56.41
. From your entry: → −$138.21 | +$575.40 | −$206.01 | +$208.21 | +$1,146.63 | +$122.15 | −$207.31 | +$863.10 | −$280.59
. If the auto-close only fills at #: → 159.58 | −$192.46
. If the auto-sell only fills at #: → 2,979.9 | −$37.10 | 46,629 | −$116.62 | 2,772.0 | −$61.74
. If you get in at #: → 3,127.5 | −$26.92 | 50,251 | −$95.18
. Only dollars can leave → $945.00
. The whole trade: → −$383.22
A long of # pays → $1,000
A trade of # each way → $1,000, | $0.55
Add # of margin to your SOL short. The exchange then closes it by forc → $50 169.98 167.86
After reserve → $7,011.11
Alert → 52,000 | 46,900 | 160.00 | 2,900.0 | 130.00
All it costs, fees included → $0.19 | $0.06 | $0.12 | $0.15 | $0.91 | $0.07 | $0.59 | $3.77 | $0.25 | $1.06 | $0.24 | $2.30 | $0.01 | $0.05
All of it → $12,345.67 | $12,343.24 | $12,338.66 | $12,341.38 | $12,345.26 | $12,344.82
All of it now → +$259.32 | −$49.91
All your money → $14,168.73
All your places together → $14,168.73
Amount → $60.50 | $2,814.40 | $100 | $500 | $1,000 | $5,000 | $20 | $50 | $200 | 25% | 50% | 75%
Amount: # → 0.01 | 1.2
Arrives → $120.00 | $249.00 | $100.00 | $99.00 | $179.29 | $1,634.80 | $717.17 | $6,542.21 | $60.00 | $59.00 | $1.20 | $0.20
Ask → 3,127.5
Ask · Limit at # → 151.31 | 151.32 | 151.33 | 151.34 | 3127.5 | 3127.6 | 3127.7 | 3127.8
Asks → 43%
At → 52,000 | +3.48% | 46,900 | −6.67% | 160.00 | +5.75% | 2,900.0 | −7.27% | 130.00 | −14.08% | −5% | −2% | −1% | +1% | +2% | +5%
At a price → 3,127.4 | 50,250 | 151.30
At auto-close → −$13.07 | −$13.06 | −$10.41 | −$1,235.55 | −$1,107.80
At auto-sell → −$12.70
At auto-sell from entry → −$314.80
At auto-sell from now · est. after fees → −$259.22
At auto-sell · after fees → −$123.00
At market, at most # → 3,143.1
At most # can come out: the exchange wants # kept in this trade. → $16.59 $497.13 | $16.59
At or above → $1235 | +1.1% | +5.8% | +1% | +2% | +3% | +5% | +2.0% | +1.0%
At or above, a price: # → 154.22 | 152.71
At or below → 6.9% | −2.0% | −1% | −2% | −3% | −5% | −1.0%
At or below, a price: # → 148.18 | 149.69 | 3064.9
At target → +$1,829.34
At the entry limit of # → 3,143.1 | +$56.41
At the target → +$293.55
At this price → 3,400.0 | 8.7%
At this price or better → 3,200.0 | 158.76
At worst → +$541 | −$288.40
Auto-close → +2.6% | 3,189.9 | −$13.06 | 3,190.1 | −$10.41 | −$404.93 | −$539.91
Auto-close # · from now → 158.00 | −$156.10
Auto-close at #, estimated from now → 158.00 | −$156.10
Auto-close covers → 3.3 | 312.19 | 279.91
Auto-close price: # → 158.96 | 3,221.2 | 155.84 | 3,285.6 | 1.2
Auto-close, not set yet → −$156.10
Auto-sell → −$269.96 | −$30.40 | −$102.64 | −$53.28 | 47,100 | −$539.90 | 133.70 | −$40.43 | −$40.44 | 11.6% | −3.0% | −$280.59 | 3,064.9 | −$12.70 | −2.2%
Auto-sell # · about → 3,010.0 | −$30.40 | 2,800.0 | −$53.28
Auto-sell # · from now → 47,100 | −$269.96
Auto-sell # · this order, about → 47,100 | −$102.64
Auto-sell # · what it covers → 47,100 | −$326.23
Auto-sell at # estimated → 47,100, | −$102.64
Auto-sell at # estimated from now → 47,100, | −$269.96 | −$539.91
Auto-sell at #, estimated → 3,010.0 | −$30.40 | 2,800.0 | −$53.28
Auto-sell covers → 0.17
Auto-sell price: # → 3,033.6 | 47,100
Auto-sell set at # → 47,100
Auto-sell, a price: # → 3033.6 | 3057.8 | 2996.7
Auto-sell, from now → 47,100 | −$539.90 | 6.3%
Available → $7,011.11 | $7,862.93 | $6,977.02 | $6,711.77 | $6,961.11 | $6,611.61 | $0.00 | $7,313.19
Available after → $6,911.33 | $6,939.74 | $6,940.18 | $6,910.82 | $7,011.11 | $6,939.77 | −$55.33 | $254.85 | $953.85
Available now # → $7,011.11
Average if all fill → 2,973.8
B → +$263.50
BTC → 25% | 50% | 75% | 50,250 | +2.53% | 0.9 | +6.4% | +3.8% | −29% | 2.8% | −$0.41
BTC # lower: → 6.3% | −$539.91
BTC #, ETH # → +2.5% +2.0% | +6.4% +6.4% | +3.8% +3.8%
BTC #, SOL # → +2.5% −3.1% | +6.4% +6.4% | +3.8% +3.8%
BTC auto-sell → 47,100 | −$539.90 | 6.3%
BTC bought → −$63.93 | −$66.22 | $8,279.00
BTC closed: # at # → 0.17 50,249 | +$258.51
BTC cost you most: # → −$70.40
BTC funding → −$0.14 | −$0.15 | −$0.16
BTC is nearest: its price has to fall # → 61.5%
BTC long → +$263.50 | $1,708.50
BTC long # → 5× | 50,250 | +2.53% | +$263.50
BTC long #, at # → 5× 19,344
BTC long, # → $8,542.50 | 5×
BTC long, # so far · BTC long, # so far → +$263.50 +$263.50
BTC long, auto-sell at # → $47,100
BTC long, to its auto-sell → −$539.90
BTC moved down at least # from the daily open on # of the last # compl → 6.27% 0 89 6.27% 0 89 | 3.10% 0 89 3.10% 0 89
BTC short #, ending not known → −$66.22
BTC short, ~ → −$66.22
BTC target → 55,500 | +$887.31 | 10.4%
BTC trades → −$70.40
BTC with a line at # → 47,000
BTC ±#, ETH ±# → 2.8% 2.8%
BTC ±#, SOL ±# → 2.8% 2.8%
BTC · Amount → −$0.14 | −$0.15 | −$0.16 | −$3.73 | −$63.93 | −$2.29
BTC · At stop → −$293.58
BTC · Change → +2.53%
BTC · Distance → 78.5%
BTC · Entry → 48,700 | 46,450
BTC · Exit → 47,010
BTC · Fee → $3.73 | $2.33 | $2.29
BTC · Filled → 0.17
BTC · Liquidation → 10,822 | 19,344 | 61.5%
BTC · Margin → $99.99 | $1,708.50
BTC · Mark → 50,250
BTC · Open P&L / ROE → +$263.50 | +15.9%
BTC · Price → 47,100 | 55,500 | 48,700 | 47,010 | 46,450
BTC · Realised → −$61.60
BTC · Size → 0.17 | 0.0099 | 0.11
BTC · Stop → 49,245
BTC · Stop / target → 47,100 | 55,500
BTC · Value → $8,542.50 | $497.48
BTC · Was → −$66.22
BTC, # a usual day → 0.9× | 50,250 | +2.53%
BTC, # traded → $913M | 50,250 | +2.53%
BTC, SOL: # so far. Show them · BTC, SOL: # so far. Show them → +$215.20 +$215.20 | 123.45
BTCBTC · Amount → −$0.14 | −$0.15 | −$0.16
BTCC · Price → 46,500
BTCC · Side → −$189.18
BTCC · Size → 0.085
Bar: the middle # of past moves → 80%
Behind trades → $2,222.22
Behind your open positions → $2,222.22
Best and worst → −$66.22 | +$83.94
Best day, to its high → +3.0%
Bid → 3,127.3 | −1% | 3,096.1 | −$7.85 | +$4.43 | −2.5% | 3,049.2 | +$11.93 | +$4.62 | +$12.11
Bid / ask → 50,249 | 50,251 | 3,127.3 | 3,127.5
Bid · Limit at # → 151.29 | 151.28 | 151.27 | 151.26 | 3127.3 | 3127.2 | 3127.1
Bitcoin → +2.53% | 50,250 | +2.5%
Bitcoin # → +2.53%
Bitcoin is up # in a week → 6.38%
Bitcoin long # → 5× | 50,250 | +2.53%
Bitcoin stands # under its highest price → 29%
Booked since ~ → −$70.40 | −$2.21 | +$83.94
Bought → 6.25
Bought # ETH → 0.15
Bought # SOL → 1.98
Bought at # → 140.00 | +$69.40
Brought, all costs inside → +$83.94 | −$66.22
Buy # → 0.83 | 2,911.6 | 6.9%
Buy # BTC at market, at no more than #. It brings no auto-sell of its  → 0.0297 50,502 0.17 0.1997 $326.23
Buy # BTC at market, at no more than #. The added # BTC gets your auto → 0.0297 50,502 0.0297 47,100 $102.64 $95.18 50,251 46,629, $116.62 0.1997
Buy # ETH → 0.83 | 2,911.6 | 6.9%
Buy # ETH at market, at no more than #. Auto-sell at #: if it fires th → 0.2227 3,143.1 3,010 $30.40 $26.92 3,127.5 2,979.9 $37.10 3,400 4
Buy back if the mark price rises to → 0.5% | 1% | 2% | 3% | 5%
Buy limit → 2,911.6
Buys → 0.8628 | 0.8387 | 0.0167
By its price → +$87.92 | −$61.60
Came in → +$2,814.40
Can leave now → $6,543.21 | $13,290.67 | $7,360.77 | $6,543 | $817 | $817.56
Cancel your ETH order at #. → 2,911.6
Change stop at # → 157.00 | 2,996.7
Changed what you have by → +$2,814.40
Close → −$539.90
Close # of your # BTC long at market, at no less than #. At the price  → 0.085 0.17 49,747 $129.31
Close # positions at market: BTC long # and SOL short #. At the prices → 2 0.17 23 $202.39 2,911.6
Close everything → +$202.39
Close half of BTC → +$129.31 | −$189.18
Close your BTC long at its entry and you’d still be down #. → $8.73
Close: # → 1.2
Closed → +$83.94
Closed, whole or in part → +$26.32 | +$87.92 | −$61.60
Closes → 0.085
Coins → $945.00 | 6.7%
Coins, the middle one → +2.00%
Costs covered → 48,752 | +$0.10 | 149.04 | +$0.18
Cover the added # too → 0.0297
Cross · # → 5× | 1×
Current exits → −$172.19 | +$122.15 | −5% | +$681.59 | +$254.62 | 50,250 | +5% | −$226.03 | −$51.83 | 151.30
Cut to # → $42,342.78
Day → +2.5% | −3.1% | +2.0%
Day by day. Enter shows what happened on it · Monday ~, # → −$64.53
Day by day. Enter shows what happened on it · Sunday ~, # → −$2.29
Day by day. Enter shows what happened on it · Today, # → −$2.90
Day by day. Enter shows what happened on it · Yesterday, # → +$80.05
Day limit · # left → $381.60
Dec → −$2.29
Deposited → +$2,814.40
Details → 0.5% | 1% | 2%
Dollars → 92.6% | $717.17 | $13,123.34 | $12,345.67
Dollars in trading → $12,345.67 | $12,343.24 | $12,047.18 | $12,445.67 | $12,245.67 | $12,524.96 | $10,709.87 | $13,062.84 | $5,802.46 | $12,405.67 | $12,285.67 | $12,346.87 | $12,344.47
Dollars in trading then → $12,095.67
Dollars in your wallet → $717.17 | $597.17 | $779.68 | $617.17 | $816.17 | $537.88 | $2,351.97 | $0.00 | $7,259.38 | $657.17 | $776.17 | $715.97 | $717.37
Dollars in your wallet then → $597.17
E → 3,400.0 | 8.7%
ETH → 2,975.0 | 0.1008 | 2,900.0 | 0.1034 | 25% | 50% | 75% | 3,127.4 | +2.00% | 0.7 | +6.4% | +3.8% | −29% | 2.8% | −$0.41 | 0.0321 | 3,400.0
ETH buy at # → 2,911.6
ETH long #, ending not known → +$83.94
ETH long, ~ → +$83.94
ETH moved down at least # from the daily open on # of the last # compl → 2.00% 0 89 2.00% 0 89 | 3.10% 0 89 3.10% 0 89
ETH moved up at least # from the daily open on # of the last # complet → 2.00% 0 89 2.00% 0 89
ETH sold → +$85.91 | +$83.94
ETH · Amount → +$85.91 | −$1.97
ETH · At stop → −$12.98
ETH · Change → +2.00%
ETH · Entry → 3,127.7
ETH · Exit → 3,190.5
ETH · Fee → $2.01 | $1.97
ETH · Margin → $499.75
ETH · Mark → 3,127.4
ETH · Price → 2,911.6 | 3,190.5 | 3,127.7
ETH · Realised → +$87.92
ETH · Size → 0.83 | 0.159 | 1.4
ETH · Stop → 3,064.9
ETH · Value → $497.27
ETH · Was → +$83.94
ETH, # a usual day → 0.7× | 3,127.4 | +2.00%
ETH, # traded → $455M | 3,127.4 | +2.00%
Entry → 48,700 | 3.1% | 149.20 | 1.4% | −$8.74 | −$3.50 | 0.17 | 50,310
Equity → $12,345.67 | $12,343.24 | $12,338.66 | $12,341.38 | $12,345.26 | $12,344.82 | $11,946.17
Equity # → $12,345.36 | $12,345.39 | $12,345.67 | $12,325.59
Equity over ~, low #, high #, change # → $13,211.01 $13,290.67 +$71.52
Est. fee → $6.62 | $0.32 | $0.23
Est. round trip → $0.57 | $0.62 | $0.58 | $61.98
Estimated P&L → −$144.66
Estimated from now, including the exit fee. Not counted. # USDC in vau → 404.04
Estimated gain from now, including the exit fee → +$972.26 | +$422.27 | +$346.26 | +$887.31 | +$172.06
Estimated loss from now, including the exit fee → −$156.10 | −$132.13 | −$19.41 | −$90.00 | −$539.91
Ethereum → +$1.97 | +2.0% | 0.0321 | 3,127.4 | $100.39 | +2.00% | 0.7%
Ethereum # → +2.00%
Ethereum fell # or more within a day on none of the last ~. → 3.3% | 7.3% | 3.0% | 2.2%
Ethereum is at #, up # in ~ → 3,127.4 2.00%
Ethereum sold → $62.51
Everything you have → $14,168.73 | +$73.49 | +0.52% | $14,168
Everything you’d have → $14,466.23 | +$297.50 | $13,633.23 | −$535.50 | $14,023.63 | −$145.10 | $14,151.80 | −$16.93 | $14,549.25 | +$380.53
Everything, before fees → −$373 | +$637
Exchange fee → $0.32 | $0.20 | $0.68 | $0.14
Falls to → 47,000
Fee → $1.00 | −$1.00 | $1.54 | $3.73 | $2.01 | $2.35 | $0.48 | $2.17 | $6.62 | $3.84 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $2.20 | $0.60 | $2.33 | $0.25
Fee inside it → $0.03
Fees → −$15.47 | −$3.73 | −$3.98 | −$1.54 | −$4.62 | −$13.18 | −$7.71 | $0.00 | −$2.93 | −$6.27
Fees and funding so far → −$4.18 | −$1.61
Filter activity: # → 1.2
For a short, the stop has to be above #. → 3,189.9 | 154.33
For futures → $12,345.67
Free → $6,543.21 | 46.2%
Free to use → $7,011.11 | $7,862.93 | $6,977.02 | $6,711.77 | $6,961.11 | $7,021.11 | $7,027.70 | $7,012.31
Free to use after → $7,862.93 | $7,437.02 | $8,714.74
From entry → −$138.21 | −$206.01
From its top → −29%
From now, # of your # trades can lose about # at the auto-sell → 1 2 $539.90
From now: → −$70.00 | +$117.50 | −$109.38 | +$94.50 | +$47.25
From the mark price now → +4.4% | +11.4% | −1.5% | +0.5% | +5.0% | −1.0% | −6.3%
From the price now → +3.5% | −7.4% | +12.4% | −10.0% | −2.0% | +5.0%
From trading to your wallet → $60.50
From your entry → −$138.21 | +$575.40 | −$206.01 | +$208.21 | +$1,146.63 | 149.20 | 48,700 | +$1,231.58 | +$127.19 | −$69.32 | +$681.59 | +$169.32 | −$280.59 | +$296.35 | +$122.15
From your wallet to trading → $717.17
Funding → −$0.07 | −$0.52 | −$0.45 | $0.00 | +0.0017% | −$0.16
Funding, past ~ → −$0.45 | −$0.07
Furthest in ~ → 1.2
Futures → 0.055% | 0.025%
High → 50,990 | 158.40 | 3,161.2
Highest ever → 70,350 | 211.82 | 4,378.4
Highest, ~ → 70,350
Hour closes below → 46,500 | 0.085
Hourly · # bars → +2.53% | −3.07% | +2.00%
How much can you lose?: # → 1.2
Hyperliquid → $13,290.67
If Bitcoin falls #, you lose # → 10% $535.50 | 6.5% $535.50 | 60% $535.50
If Bitcoin rises #, you make # → 5.0% $427.13
If Ethereum falls #, you lose # → 7.3% $7.30
If Ethereum goes to zero, you lose # → $100.39
If Ethereum rises #, you make # → 100% $100.39
If SOL rises # → 5% | −$174.00
If SOL rises #, your short costs about # more than your SOL makes. → 10% $253
If Solana falls #, you make # → 14% $380.53 | 20% $586.61
If Solana rises #, you lose # → 20% $191.88
If every auto-exit fires → −$539.90
If every target is reached → +$887.31
If everything falls #, you lose # → 10% $372.51 | 25% $269.82
If everything falls #, you’d lose about #. Of your trades, one would e → 10% $373
If everything goes to zero, you make # → $318.01
If it fires, your SOL makes → −$1.09 | +$50.01 | −$40.44
If it gets there, you make → +$186.63 | +$116.40
If it gets there, your SOL makes → +$186.63 | +$163.64 | +$116.40
If the auto-close fires, # → +2.6%
If the auto-close only fills at # → 159.58 | −$192.46
If the auto-sell at # fires → 3,025.0 | −$123.45
If the auto-sell fires, # → −3.0% | −$17.96 | −2.2% | −$60.93 | −$59.23 | −$1.18
If the auto-sell only fills at # → 2,979.9 | −$37.10 | 46,629 | −$116.62 | 2,772.0 | −$61.74
If you get in at # → 3,127.5 | −$26.92 | 50,251 | −$95.18
In a day → −$3.44 | +$2.82 | −$17.22 | +$14.11 | −$98.17 | +$119.85 | −$294.20 | +$240.98 | −$32.55 | +$26.66 | −$14.11 | +$17.22 | −$2.82 | +$3.44
In a month → +3.81% | +3.80%
In a week → +$0.32 | +$6.52 | +$1.61 | +$32.60 | −$226.89 | −$11.21 | +$27.51 | +$556.97 | +$3.04 | +$61.61 | +6.38% | −$32.60 | −$1.61 | −$6.52 | −$0.32
In at → 149.20 | 48,700 | 3,127.7 | +2.0% | 46,450 | −1.2%
In at # → 48,700 | 149.20 | $151.30 | $3,127.4
In coins. Only dollars can leave the trading account → $945.00
In dollars or in SOL: “#” or “# sol”. → 200 0.01
In the last ~ → +$73.49
In this trade → $513.72 | $563.72 | $503.72 | $497.13 | $512.52
In this trade now → $513.72
In trading → 6.25 | $945.00 | −2.95% | $12,345.67
In your wallet → 0.0321 | $100.39 | +2.00% | $717.17
In your wallet, coins and dollars → $817.56
In ~ → −$28.75 | +$1.97 | +2.53% | −3.07% | +2.00%
Index → 50,250 | 3,127.4
Isolated · # → 7×
It brings → +$129.31 | −$12.62 | +$384.65 | +$202.39
It brings, fees included → +$129.31 | −$52.06 | +$64.65 | −$12.62 | +$254.45 | +$427.99 | +$2.97 | −$2.64 | +$0.05
It brought → +$258.51
It cost so far → −$4.18 | −$1.61
It cost you # each. → 140.10
It is → $14,168.73
It is liquidated at → 46,078 | 167.93 | 218,539 | 167.84 | 222,732
It is yours, kept in trading → 151.20 | −2.95%
It made → +$83.94
It was → $10,803.71 | $10,855.56 | $14,095.24 | $10,745.63
Keep BTC: # → 0.17
Kept back → $3,580.24 | 25.2%
Kept by Hyperliquid, → +$71.52
Kept by: Hyperliquid → $13,290.67 | +$71.52
Kept by: Only you → $817.56
Leave the added # without an auto-sell → 0.0297
Leaves → $120.00 | $250.00
Leverage → 1× | 2× | 3× | 5× | 10× | 20× | 0.97×
Limit → 3,200.0 | 8× | 50,251 | +$254.79 | 151.31 | −$52.06 | 3,127.5
Limit orders → 4×
Liq. → 61.5%
Liq. # → 10,822 | 167.97 | 46,078 | 46,079 | 169.03 | 169.02
Liquidation → 19,344 | 167.86 133.48 | 167.86 | 133.48 | 20,321 | 19,344 14,797 | 14,797 | 169.98 | −$432.92 | 10.9% | −$280.59 | 8,841 | 465.25 | 167.15
Liquidation of all of it → 168.76 | 169.07 | 169.05 | 167.84
Liquidation then → 167.86 | 169.98 | 167.43 | 167.80
Liquidation then # away → 12.3% | 15% | 20% | 30% | 50% | 10.7% | 10.5%
Long → 5× | $8,543 | 47,100 | 55,500 | $4,271 | +$129.32 | +$263.50 | +15.9% | 1.4 | +$83.94
Long # → $1,000
Long BTC → $1,492.45
Long ETH → $696.49
Long ETH with # orders → $899.86
Longs pay shorts → +0.0017%
Loss → 25% | 50% | 75% | 0.5% | 1% | 2% | 10%
Loss at the auto-sell → 0.5% | 1% | 2% | 3%
Low → 48,620 | 149.90 | 3,021.9
Made by your trades since ~ → +$10.33
Made you in #h → +$1.97
Margin → $513.72 | $7,524.83
Margin + fee → $99.50 | $0.28 | $71.09 | $488.76 | $0.27 | $70.65 | $100.01 | $497.25 | $499.78 | $0.13 | $7,047.06 | $19.38 | $6,730.28 | $25.98 | $6,033.97 | $23.29
Margin used → 18.0%
Margin · fee on fill → $0.00 | $0.13 | $71.34
Mark → +5% | 50,250 | +$254.62 | 151.30 | −$51.83 | 3,127.4
Market → 4×
Max to add → $7,011.11
Monday ~ → −$64.53 | −$63.93
Monday ~, #, # of # won → −$64.53 0 1
Money arrives → +$60.50
Month → +3.8%
Move it from your wallet to trading → $717.17
Moves the liquidation of your BTC long to → 48,675
Never worse than → 49,747 | 152.82 | 3,143.1 | 50,502
No target → −$48.30 | −9.9% | −$539.90
None shown → 46,000
Not all of it is done → +$258.51
Now → 151.30 | 50,250 | $7,011.11
Now · trade since entry → 3,127.4 | +0.03% | 50,250 | +0.12%
Of everything you have → 6.7% | 0.7%
On its way → $60.50 | 0.4%
Only you → $817.56
Only you have the key → $817.56 | $60.00 | $1.20
Only you hold it → $817.56
Open P&L → −$184.30 | +$215.20 | −$48.30
Open interest → $754M | $46.9M
Open on the desk → 48,620 50,990 | 149.90 158.40 | 3,021.9 3,161.2
Open since ~, ~ → +$259.32 | −$49.91
Open trades → +$215.20
Order value → $696.49 | $1,280.00 | $1,492.45 | $899.86
Our fee → $0.07 | $0.12 | $0.15 | $0.09
Out at → 3,190.5 | 47,010
Position at price → −5% | +5% | 0%
Price → 140.00
Price change · # at # estimated # → −5% 47,738, −$308.49 | −5% 47,738, −$172.19 | +5% 52,763, +$681.59 | 0% 50,250, +$254.62
Price change · # at #, estimated # → −5% 143.74 +$122.15 | −5% 2,971.0 −$12.70 | −5% 2,971.0 +$24.44 | −5% 2,971.0 +$24.62 | +5% 158.87 −$226.03 | 0% 151.30 −$51.83
Price now → 50,249 | 151.31 | 3,127.5 | 50,251 | 151.21 | 2,973.8 | 50,250 | 151.30 | 3,127.4
Price of one → 160.00 | 154.22 | 148.18 | 152.71 | 149.69
Price of one, on average → 151.19 | 151.21
Price you get → 50,249 | 151.31 | 3,127.5 | 50,251 | 2,973.8
Put into this trade → 15% | 20% | 30% | 50%
Result → −$146.70
Review · Close # → 25%
S → −$48.30 | +$12.62
SOL → 25% | 50% | 75% | 0.045% | 0.015% | 0.055% | 0.025% | 151.30 | −3.07% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | +$0.50 | $945.00 | 10%
SOL funding → −$0.07
SOL has no auto-close. # higher · Liquidation: → 10.9% | −$380.88
SOL is nearest: its price has to rise # → 10.9%
SOL moved up at least # from the daily open on # of the last # complet → 2.01% 0 89 2.01% 0 89 | 2.02% 0 89 2.02% 0 89
SOL short → −$48.30 | $513.72
SOL short # → 7× | 151.30 | −3.07% | −$48.30
SOL short #, at # → 7× 167.86
SOL short, # → $3,479.90 | 7×
SOL short, # so far · SOL short, # so far → −$48.30 −$48.30
SOL sold → $3,431.60
SOL trades → −$2.21
SOL you own, auto-sell → 133.7 | −$109.83 | 11.6% | 133.70
SOL you own, to its auto-sell → −$109.83
SOL · Amount → −$0.07 | −$1.54
SOL · Change → −3.07%
SOL · Entry → 149.20
SOL · Fee → $1.54 | $0.60
SOL · Liquidation → 167.86 | 10.9%
SOL · Margin → $0.00 | $513.72
SOL · Mark → 151.30
SOL · Open P&L / ROE → −$48.30 | −9.9%
SOL · Price → 149.20 | 140.00 | 162.50
SOL · Size → 3.28 | 6.25
SOL · Stop → 148.27
SOL · Value → $3,479.90 | $496.30
SOL, # a usual day → 1.1× | 151.30 | −3.07%
SOL, # traded → $87.4M | 151.30 | −3.07%
SOL, BTC → −$0.36
SOLSOL · Amount → −$0.07
Saturday ~ → $50,250
Select limit ETH #: on → 2911.6
Sell # ETH at # or better. It has no auto-close. → 0.4 3,200
Sell # SOL at # or more, for about # after fees of about #. It waits u → 6.25 158.76 $992.00 $0.25 6.25
Sell all of your SOL → $992.25
Sell if it falls to → 2% | 3% | 5% | 8% | 12%
Sell if the mark price falls to → 1% | 2% | 3% | 5% | 8%
Sell when it reaches → 5% | 10% | 15% | 25%
Sell when the mark price reaches → 5% | 10% | 15% | 25%
Sells → 9.59 | 14.79 | 14.38 | 0.28
Sending from trading costs # and takes ~ → $1.00
Set the auto-close of your SOL short at a mark price of # for all of i → 158, 140,
Set the stop and the target → 158.00
Set the target → 143.74
Set the target of your SOL short at a mark price of #, for all of it. → 143.74
Set your leverage in ETH to #x, cross margin. Your resting ETH order t → 4 0.3026 3 2,900 3,050 2,800 | 3,050.0 | 0.0984
Share → 47,100 | 55,500
Shared with you → 3,127.4 | +2.00%
Short → $3,480 | 7× | 158.00 | 140.00 | 0.11 | −$66.22 | −$48.30 | −9.9% | −$347.99
Short ETH → $1,280.00
Since then → +$69.40
Size → 0.085 | 5.75 | 0.17 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026 | 6.25
Size step → $497.48 | $499.26 | $486.33 | $496.30 | $499.98 | $499.74 | $499.32 | $499.77 | $35,231.08 | $47,231.23
So far → +$263.50 | +15.9% | −$48.30 | −9.9%
So your size is # ETH, # → 1.0161 $3,177.85 | 0.5% | 1% | 2% | 3%
Solana → 6.7% | −$28.75 | −3.0% | 6.25 | 151.20 | $945.00 | −2.95% | 8.2231 | $1,243.33 | −3.07% | 151.30 | −3.1%
Solana # → −3.07%
Solana is down # in ~ → 3.07%
Solana is down # in ~. The reason isn’t known here → 3.07%
Solana rose # or more within a day on none of the last ~. → 2.6%
Solana short # → 7× | 151.30 | −3.07%
Spread → 0.02 | 0.2
Spread # → 50,249 | 40.00000 | 40.000 | 50,248 | 80.00000 | 120.000 | 50,247 | 120.00000 | 240.000 | 50,246 | 160.00000 | 400.000 | 0.02 | 151.29 | 40.00 | 151.28 | 80.00 | 120.00 | 151.27 | 240.00 | 151.26 | 160.00 | 400.00 | 0.2 | 3,127.3 | 40.0000 | 3,127.2 | 80.0000 | 3,127.1 | 120.0000 | 3,127.0 | 160.0000
Spread # · Slippage # · Both fees # → $0.02 $0.00 $0.55 | $0.07 $0.00 $0.55 | $0.03 $0.00 $0.53 | $0.03 $0.00 $0.55 | $5.60 $9.79 $46.59
Still open, at the price of now → +$263.50 | −$48.30
Still open, counts on the day it ends → +$215.20 | +$12.62
Stop → 47,100
Stop / target → 3,025.0 | 3,420.0
Stop here → −$314.57 | −$252.04
Stop · Active → 0.17
Sunday ~ → −$2.29
Sunday ~, #, no trade ended → −$2.29
Take # of margin out of your SOL short. The exchange then closes it by → $16.59 167.15 167.86
Take half → +$277.30 | +$219.62
Take out of this trade: # → 1.2
Take profit → +$551.95 | +$438.34
Take the auto-sell at # off your BTC long. Your position then has no a → 47,100
Target → +$443.65 | +$887.31 | +$59.88 | 55,500 | 3% | 5% | 8% | 12% | +$1,146.63 | −1% | −2% | −3% | −5% | +1% | +2% | +3% | +5% | +$665.48 | 3,002.3
Target # → 3,400.0 | +$59.88
Target # · est. → 3,400.0 | +$59.88
Target # · from now → 55,500 | +$443.65 | 140.00 | +$258.12
Target at # → 3,400.0 | +$59.88
Target at # estimated from now → 55,500, | +$443.65 | +$887.31
Target at #, estimated from now → 140.00 | +$258.12
Target price: # → 55,500
Target set at # → 55,500
Target · Active → 0.17
Target, from now → 55,500 | +$887.31 | 10.4%
Target, not set yet → +$258.12 | +$172.06
Tells you → 3,400.0 | 8.7%
Tells you: ETH → 3,400 | 8.7% | 3,400.0
That is # away. → 10.9%
That is worth less than the smallest order, #. Close all of it at the  → $10
The exchange closes it by force at → 167.86
The exchange keeps it back → $3,580.24
The exchange then closes it by force at → 169.98 | 167.43 | 167.15
The exchange wants kept → $497.13 | $16.59
The last ~, side by side → −2%
The price has to go → 6.9%
The price since then → −$48.30 | +$263.50
The smallest order here is # SOL, worth at least #. → 0.063 $10 | 0.067 $10
The smallest sale is # SOL now, about #. → 0.067 $10.13
The stop would fire at once: the price is # now. → 151.3
The whole trade → +$83.94
The whole trade at its auto-sells → −$383.22
Their auto-sell, # → −3.2% | 3,025.0
Their target, # → +9.4% | 3,420.0
They got in at → 3,126.5 | 0.0%
This close alone → +$85.91 | −$63.93
This closes your long → 50,250 | +2.53%
Time → 50,250 | 0.37000 | 151.30 | 0.37 | 3,127.4 | 0.3700
To liquidation from there → 62.8% | 4.9% | 29.1%
Today → −$2.90 | −$0.36
Today, #, no trade ended → −$2.90
Together → −$253.49 | −$372.51
Total → 50,251 | 30.00000 | 30.000 | 50,252 | 60.00000 | 90.000 | 50,253 | 90.00000 | 180.000 | 50,254 | 120.00000 | 300.000 | 50,250 | 151.31 | 30.00 | 151.32 | 60.00 | 90.00 | 151.33 | 180.00 | 151.34 | 120.00 | 300.00 | 151.30 | 3,127.5 | 30.0000 | 3,127.6 | 60.0000 | 3,127.7 | 90.0000 | 3,127.8 | 120.0000 | 3,127.4
Traded → $913M | $87.4M | $455M
Traded in #h → $913M | $87M | $455M
Traded in ~ → $48,000.00
Trades → $2,222.22 | 15.7%
Trades closed → +$26.32
Trades in steps of # BTC. Size rounds down. → 0.00001
Trades in steps of # ETH. Size rounds down. → 0.0001
Trades in steps of # SOL. Size rounds down. → 0.01
Trading → $13,290.67 | −$14.47 | −$12.18 | +$71.52
Trading account → $12,345.67 | $12,343.24 | $12,338.66 | $12,341.38 | $12,345.26 | $12,344.82
Trading made, ~ to today → +$10.33
Trading to your wallet costs # and takes ~ → $1.00
Trading, can leave now → $6,543.21
Trading: # → $13,290.67
Try #k, # or =#/# · Drag to adjust → 2 0.5% 1000 3 | 154.33 | 3064.9 | 148.27 | 3189.9 | 154.34 | 3190.1 | 35231.58 | 47232.73 | 145.25 | 279.91 | 3002.3
Try BTC long at # → 1×
Try ETH long at # → 1×
Try SOL long at # → 1×
Try exit · net → +5% | 3,283.8 | +$23.75 | +2.5% | 3,205.6 | +$11.60
Tuesday ~ → −$3.89
Turn SOL around → $6,960.26
Turn your SOL short of # into a long of the same size. Close all of yo → 23 23 152.82 $52.06 23 152.06
USDC → 10% | 25% | 50% | $2 | $10 | $50
USDC deposited → +$2,814.40 | $14,169 | +0.52%
USDC withdrawn → +$60.50 | $60.50 | −$61.50
USDC · Amount → −$61.50 | +$2,814.40
Under its highest price → −29%
Until now # → 55,500 | 5% | 10% | 15% | 25% | 50% | 47,100 | 1% | 2% | 3% | 8% | 133.70 | 12%
Until now #, # away. → 167.86 10.9%
Usual day → 2.8%
Waits for its price → 3,127.4 | +2.00%
Wednesday ~ → −$0.29
Week → +6.4%
What # could do → $100 | $500 | $3,480 | $8,543 | $945
What a long of # pays, or gets, for one day → $1,000
What came out → +$83.94 | −$66.22
What fits · → $7,011.11 | $500.00
What happened, newest first → +$10.33 | +$11.85 | −$1.00 | −$0.52
What is left, at its stop # from now → 47,100, | −$269.96 | −$404.93
What it changed in all you have → −$1.00 | +$2,814.40
What you had at the first hour of December isn’t known, so it begins w → 1.2
When BTC closes the hour below # close half of BTC → 46,500,
When Bitcoin reaches → −10% | −5% | −2% | +2% | +5% | +10%
When it reaches → −10% | −5% | −2% | +2% | +5% | +10%
Whole position → −$383.22
Whole trade, stopped → −$383.22
With this order → −$308.49 | −5% | −$12.70 | +$24.44 | +$24.62
Withdrawals → −$1.00
Withdrawing to your wallet → $1.00
Without an auto-close you can lose about # if it rises #. An auto-clos → $465.42 10.9%
Worst day, to its low → −3.7%
Worst price → 50,502 | 150.54 | 3,143.1 | 152.06 | 49,998 | 3,111.7
Worst price · Est. fee → 49,747 | $2.35 | 152.82 | $3.84 | 3,143.1 | $0.39 | 50,502 | $0.83
Worth → $4,466.70 | $4,271.17 | $870.03 | $8,670.00 | $12,022.46 | $6,960.26 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86 | $4,271.25 | $3,480.13 | $875.00 | $5,171.10 | $2,135.58 | $8,542.33 | $181.57
Worth: # → 1.2
Year → −20% | $14,168.73 | +$498.77 | $13,290.67 | +$71.52 | +$73.49 | +$550.62 | +$608.70
Yesterday → +$80.05 | −$0.16
Yesterday, #, # of # won → +$80.05 1 1
You add to your short → 151.30 | −3.07%
You added → +$2,814.40
You are up # in ~ → $73.49
You can use # → $7,011.11 | $25 | $100 | $500 | $1,000 | $5,000 | $6,829.86 | $7,313.19
You can use # in trading → $7,011.11
You earn when it rises → 3,127.4 | +2.00%
You get → $479.88 | $249.86 | $999.75 | $963.63 | $954.20 | $992.00 | $249.85 | $9,160.31 | $183.21
You get about → $302.21 | $874.52 | $1,062.23 | $236.03 | $944.42 | $835.17 | $1,039.24 | $992.00 | $236.02 | $944.41
You get about, after fees → $874.52 | $1,062.23 | $925.62 | $992.00
You get at least → $300.71 | $479.88 | $234.85 | $249.85 | $939.73 | $999.75 | $963.63 | $954.19 | $9,160.30 | $183.20
You get dollars in trading → 151.20 | −2.95%
You got → $62.51
You got in at → 48,700
You have # → $14,168.73
You have # SOL → 6.25
You have # SOL free to sell. → 6.25
You have # in dollars → $13,123.34
You have now → $14,168.73
You made # since ~ → $608.70
You own → $945.00
You own # ETH, worth # → 0.0321 $100.39
You own # SOL, worth # → 6.25 $945.00
You paid # in fees in ~ → $15.47
You paid # in fees this week. → $13.18
You paid in ~ → −$15.47
You pay → 25% | 50% | 75%
You pay #. The sender pays the network fee → $0
You pay at most → $99.99 | $1,752.71 | $7,010.98 | $7,010.99 | $7,011.04 | $59.88
You pay: # → 1.2
You sell → 25% | 50% | 75%
You sell: # → 0.01 | 1.2
You would have → $14,166.30 | $14,168.73 | $14,048.73
Your # ETH → 0.0321 | +$100.39 | −$7.30 | −$100.39
Your # ETH, from now → 0.0321 | −$7.30
Your # ETH, in ~ → 0.0321 | +$1.97
Your # SOL → 6.25 | +$189.00
Your # SOL, from now → 6.25 | +$55.00 | −$109.38
Your # SOL, since ~ → 6.25 | +$69.40
Your # SOL, sold at your stop at # → 6.25 133.70 | −$109.38
Your BTC limit filled at # → 48,700
Your BTC long has cost you # so far → $4.18
Your BTC trades lost # this month, costs inside → $70.40
Your BTC trades made # in all → $193.10
Your ETH trades made # in all → $83.94
Your ETH trades made # this week, costs inside → $83.94
Your SOL short has no auto-close. A # rise costs about #. → 5% $174
Your SOL trades lost # in all → $50.51
Your auto-sell until now → 47,100 | 133.70
Your best trade this month: ETH long, # → +$83.94
Your best trade: ETH long, # → +$83.94
Your coins → −$105 | +$125 | +$76.02 | +$69.10 | +$74.95 | +$78.03 | −$104.54 | −$209.76 | −$134.47 | −$26.78
Your last trade: ETH long, # → +$83.94
Your long # → 5× | +$427.13
Your long #, ends at its stop → 5× | −$535.50
Your long #, worth # → 5× $8,543 | +$263.50
Your long gets smaller → 50,250 | +2.53%
Your long, still open → +$263.50
Your open trades → +$520.34
Your order filled → $469.13
Your other coins have no auto-sell, worth → $100.39
Your price → 51,000 | 3,200.0
Your short # → 7× | +$489.90 | +$695.98
Your short #, closed by force → 7× | −$380.88
Your short #, worth # → 7× $3,480 | −$48.30
Your short #, ~ → 7×
Your short, still open → −$48.30
Your stop at # comes first and closes it. → 47,100
Your stop at # sells your SOL on the way. → 133.70
Your stop closes it on the way, at #. → 47,100
Your target until now → 55,500
Your trades → −$268 | +$512 | +$491.66 | +$445.66 | −$267.97 | +$527.77 | −$135.35 | +$107.06 | +$546.66
Your trades and other fees → +$100.27
Your trades are worth # times what lies in trading → 1.0
Your trades lost # on Monday, costs inside → $64.53
Your trades made # last month, costs inside → $0.00
Your trades made # on Friday, costs inside → $0.00
Your trades made # this month, costs inside → $10.33
Your trades made # this week, costs inside → $12.62
Your trades made # yesterday, costs inside → $80.05
Your trading account, in ~ → +$71.52
Your wallet → $817.56 | 5.8%
Your wallet, can leave now → $817.56
Your wallet: # → $817.56
Your worst trade: BTC short, # → −$66.22
a day → −$0.41 | +$0.50
a day ago → +2%
all # BTC → 0.17
all fees inside → +$80.05 | −$64.53
all of it, at # → 47,100 | 55,500
all prices → +20%
at → 3,127.3 | $875.00 | 3% | 5% | 8% | 12% | 10% | 20% | 47,100 | 55,500 | 48,700 | 149.20 | 47,900
at # → 3,400.0 | 2,911.6 | 140.00 | 45,225 | 181.56 | 47,000 | 6,254.8 | 52,763 | 130.00 | 2,900.0 | 121.04 | 20,100
at least → 6.3% | 2.0% | 3.1%
at one auto-close, one stays open → +$887.31
at the end → $14,168.73 | $10,802.64
at worst, if it rises # → 10.9% | −$465.42 | $465.42
auto-sell → 61.5%
bought at → 140.00 | +$69.40
by its price, at worst → −$465.42
can leave now → $6,543
close it → $1,708.50 | $513.72
ending not known → +$83.94 | −$66.22
estimated, at # → 3,010.0 | 2,800.0
estimated, at # for this order → 47,100
fell → 1.46B
fell. Median move → +2.0% | $1.46B
for a loss of about → $39.56 | $61.01 | $60.93 | $59.23 | $59.32 | $1.18 | $1.16
from now, at # → 47,100 | 55,500 | 158.00 | 140.00 | 143.74
held ~ → +$83.94 | −$66.22
in #h → +$550.62 | +4.04% | +$498.77 | +3.65% | +$499 | +$551 | 6.25 | 48,620 | 50,990 | 149.90 | 158.40 | 0.0321 | 3,021.9 | 3,161.2 | +$608.70 | +4.49% | +$609 | $60.00 | $13,290.67 | $1.20
in at # → 149.20
in trading → $817
in your wallet → 0.02
long → +$263.50 | +15.9% | 47,100 | −$539.90 | 6.3% | 55,500 | +$887.31 | 10.4% | 19,344 | 61.5% | +$83.94 | 0.17
network fee → $1.00 | $60.50
no trade ended → −$64.53 | +$80.05 | −$2.90
now → $14,168.73
of → +$83.94 | −$66.22 | 26.3 | 0.1997 | 335.19 | 302.91
on its way → $60.50 | $1.00
one line → −$2.29 | −$1.00
only you hold it → $817.56
open trades, fees → −$7.39
perpetual → 50,250 | +2.53% | 151.30 | −3.07% | 3,127.4 | +2.00% | $50,250 | $151 | $3,127.4
put more in, or take some out → $513.72
short → −$48.30 | −9.9% | 167.86 | 10.9% | −$66.22
somebody → $1.00
times → −$0.36
to → 157.00 | 2,996.7
worth → $8,542.50 | $3,410.21 | $8,713.35
worth then → −$539.90
you can lose about # if it rises # → $465.42 10.9%
your wallet → $1.00
~, ~ UTC → $10,802.64
~, ~ to ~, held ~ → +$83.94
~, ~ to ~, ~, held ~ → −$66.22
~, ~ · the whole trade, after fees → +$83.94 | −$66.22
· # stop → 2%
· #d → $15.47 | −$0.52
▲ Bids → 57%
`;
const TRUE_IF = `
 → $14,169 | +0.52% | $14,168.73 | +$297.50 | $14,466.23 | −$535.50 | $13,633.23 | −$145.10 | $14,023.63 | −$16.93 | $14,151.80 | +$380.53 | $14,549.25 | 123.45 | $50,250 | $151.30 | $3,127.4 | 2,911.6 | 2911.6 | 56,000 | 52,000 | 0.01 | 49,500 | $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 50,250 | 3,127.4
# BTC → 0.085 | 0.0297 | 0.17 | $8,542.50 | 0.11 | 0.0099
# ETH → 0.0121 | 0.2227 | 0.4 | 0.3026 | 0.0321 | $100.39 | +$1.97 | +2.00% | 2,814.7 | $90.35 | −$10.04 | 0.159 | 1.4 | 0.0221 | 0.01 | 0.1555 | 1.0124 | 3,565.2 | $114.44 | +$14.05
# ETH · # → 1.0161 $3,177.85 | 0.159 $497.27
# SOL → 1.9731117 | 1.98 | 6.25 | $945.00 | −$28.75 | −2.95% | 136.08 | $850.50 | −$94.50 | 11.5 | $3,479.90 | 0.6577039 | 3.3 | 172.37 | $1,077.30 | +$132.30
# SOL · # → 9.59 $1,467.27
# above the mark price now → 4.4% | 0.5% | 1% | 2% | 3% | 5% | 11.4%
# above the price now → 12.4% | 5% | 10% | 15% | 25% | 50%
# away → 3.0% | −$17.96 | 2.6% | 10.9% | 61.5%
# below the mark price now → 1.5%
# below the price now → 7.4%
# free → $7,011.11
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10%
# if it only fills at # → −$18.15 155.87 | −$17.45 3,034.3
# of # BTC → 0.085 0.17
# opened at # → −$10.59 151.29 | −$10.27 3,127.5
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4
#h high → 50,990 | +$380.35 | 158.40 | −$215.22 | 3,161.2 | +1% | 3,158.7 | +$4.31
#h low → 48,620 | −$22.33 | 149.90 | −$19.61 | 3,021.9
. From your entry: → −$138.21 | +$575.40 | −$206.01 | +$208.21 | +$1,146.63
All it costs, fees included → $0.19 | $0.06 | $0.12
Amount: # → 0.01
Arrives → $120.00 | $249.00 | $100.00 | $99.00
At a price → 3,127.4 | 50,250
At auto-close → −$13.07
At or above → $1235 | +1.1% | +5.8% | +1% | +2% | +3% | +5%
At or below → 6.9%
At this price or better → 3,200.0
Auto-close → +2.6%
Auto-close covers → 3.3
Auto-sell → −$269.96 | −$30.40 | −$102.64 | −$53.28 | 47,100 | −$539.90 | 133.70 | −$40.43 | −$40.44 | 11.6% | −3.0% | −$280.59 | 3,064.9 | −$12.70
Auto-sell hit → −$535.50
Auto-sell price: # → 3,033.6
Auto-sell, a price: # → 3033.6
Available → $7,011.11 | $7,862.93 | $6,977.02 | $6,711.77 | $6,961.11 | $6,611.61
Available after → $6,911.33 | $6,939.74
BTC bought → −$63.93 | −$66.22
BTC · Entry → 48,700
Back to now → $13,796 | −$372.51 | $14,826 | +$657.97
Bid → 3,127.3 | −1% | 3,096.1 | −$7.85
Change by trade → −$267.97 | +$511.62
Change from now → −$535.50 | +$347.99 | +$892.50 | −$380.88
Change stop at # → 157.00
Coins → −$104.54 | $945.00 | 6.7% | +$146.35
Current exits → −$172.19 | +$122.15 | −5%
Dollars in trading → $12,345.67 | $12,077.70 | $12,445.67 | $12,245.67 | $12,857.29
Dollars in your wallet → $717.17 | $779.68 | $617.17 | $816.17
Esc → −10% $13,796 | +14% $14,827
Est. round trip → $0.57 | $0.62
Estimated gain from now, including the exit fee → +$972.26
Estimated loss from now, including the exit fee → −$156.10 | −$132.13
Ethereum → +$1.97 | +2.0% | 0.0321 | 2,814.7 | −$10.04 | $90.35 | 0.7% | +2.00% | 3,127.4 | $100.39 | 3,565.2 | +$14.05 | $114.44
Ethereum fell # or more within a day on none of the last ~. → 3.3% | 7.3% | 3.0%
Fee → $1.00 | −$1.00 | $1.54 | $3.73 | $2.01 | $2.35 | $0.48 | $2.17 | $6.62 | $3.84 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $2.20 | $0.60 | $2.33
Fees → −$15.47 | −$3.73 | −$3.98 | −$1.54 | −$4.62 | −$13.18 | −$7.71 | $0.00 | −$2.93
Fills → −$80.46
Free to use → $7,011.11 | $7,862.93 | $6,977.02 | $6,711.77 | $6,961.11 | $7,021.11
Free to use after → $7,862.93
From now: → −$70.00 | +$117.50
From the mark price now → +4.4% | +11.4% | −1.5%
From the price now → +3.5% | −7.4% | +12.4%
From your entry → −$138.21 | +$575.40 | −$206.01 | +$208.21 | +$1,146.63 | 149.20 | 48,700 | +$1,231.58 | +$127.19
If every price falls # → 10%
If every price rises # → 14%
If it fires, your SOL makes → −$1.09
If it gets there, you make → +$186.63
If it gets there, your SOL makes → +$186.63
If the auto-sell fires, # → −3.0% | −$17.96
In a day → −$3.44 | +$2.82 | −$17.22 | +$14.11 | −$98.17 | +$119.85 | −$294.20 | +$240.98 | −$32.55 | +$26.66
In a week → +$0.32 | +$6.52 | +$1.61 | +$32.60 | −$226.89 | −$11.21 | +$27.51 | +$556.97 | +$3.04 | +$61.61 | +6.38%
In at # → 48,700 | 149.20
In this trade → $513.72 | $563.72 | $503.72
It brings, fees included → +$129.31 | −$52.06
It was → $10,803.71
Leverage → 1× | 2× | 3× | 5× | 10× | 20×
Limit → 3,200.0 | 8×
Liq. # → 10,822 | 167.97
Liquidated → −$380.88
Liquidation → 19,344 | 167.86 133.48 | 167.86 | 133.48 | 20,321 | 19,344 14,797 | 14,797 | 169.98 | −$432.92 | 10.9% | −$280.59
Liquidation of all of it → 168.76
Liquidation then → 167.86 | 169.98 | 167.43
Liquidation then # away → 12.3% | 15% | 20% | 30% | 50% | 10.7%
Long → 47,100 | 55,500 | −$272.00 | $8,543 | +$263.50 | +15.9% | 1.4 | +$83.94 | +$1,156.00
Loss → 25% | 50% | 75% | 0.5% | 1% | 2%
Margin → $513.72
Margin + fee → $99.50 | $0.28 | $71.09 | $488.76 | $0.27
No target → +$299.69 | −$48.30 | −9.9% | −$539.90 | −$429.18
Only you have the key → $817.56
Open → +$347.99
Open P&L → −$184.30 | +$215.20
Open trades → +$27.69 | +$215.20 | +$726.82
Position at price → −5%
Price change · # at # estimated # → −5% 47,738, −$308.49
Price change · # at #, estimated # → −5% 143.74 +$122.15 | −5% 2,971.0 −$12.70
Price of one → 160.00
Projected account value → $13,796 | −$372.51 | $14,826 | +$657.97
SOL → 25% | 50% | 75% | 0.045% | 0.015% | 0.055% | 0.025% | 151.30 | −3.07% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | +$0.50 | $945.00
SOL moved up at least # from the daily open on # of the last # complet → 2.01% 0 89 2.01% 0 89
SOL · Price → 149.20 | 140.00
Sells → 9.59
Short → 136.17 | $3,480 | 0.11 | −$66.22 | −$48.30 | −9.9% | 167.86
Size → 0.085 | 5.75 | 0.17 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
Size step → $497.48 | $499.26 | $486.33
Solana → 6.7% | −$28.75 | −3.0% | 6.25 | 136.08 | −$94.50 | $850.50 | −3.07% | 151.20 | $945.00 | −2.95% | 151.30 | −3.1% | 172.37 | +$132.30 | $1,077.30
Spread # · Slippage # · Both fees # → $0.02 $0.00 $0.55 | $0.07 $0.00 $0.55 | $0.03 $0.00 $0.53
Target → +$443.65 | +$887.31 | +$59.88 | 55,500 | 3% | 5% | 8% | 12% | +$1,146.63
Target hit → +$892.50
Target, not set yet → +$258.12
The exchange then closes it by force at → 169.98 | 167.43
The time, or a move of every price · If everything falls # → 10%
The time, or a move of every price · If everything rises # → 14%
Today → −$2.90
Trades → −$267.97 | $2,222.22 | 15.7% | +$511.62
Try #k, # or =#/# · Drag to adjust → 2 0.5% 1000 3 | 154.33 | 3064.9
What happened, newest first → +$10.33
What is left, at its stop # from now → 47,100, | −$269.96
With this order → −$308.49 | −5% | −$12.70
Worst price → 50,502 | 150.54 | 3,143.1
Worth → $4,466.70 | $4,271.17 | $870.03 | $8,670.00 | $12,022.46 | $6,960.26 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86 | $4,271.25 | $3,480.13 | $875.00 | $5,171.10
Year → −20% | $14,168.73 | +$498.77 | $13,290.67 | +$71.52
Yesterday → +$80.05
You can use # → $7,011.11 | $25 | $100 | $500 | $1,000 | $5,000 | $6,829.86
You get → $479.88
You get about → $302.21 | $874.52 | $1,062.23
You get about, after fees → $874.52 | $1,062.23
You get at least → $300.71 | $479.88
You pay at most → $99.99
You sell: # → 0.01
Your coins → −$105 | +$125 | +$76.02 | +$69.10 | +$74.95 | +$78.03 | −$104.54 | −$209.76 | −$134.47
Your trades → −$268 | +$512 | +$491.66 | +$445.66 | −$267.97 | +$527.77 | −$135.35
buy at # → 2,911.6 | −$80.46
for a loss of about → $39.56
from now, at # → 47,100 | 55,500 | 158.00 | 140.00
in #h → +$498.77 | +3.65% | +$499 | 6.25 | 48,620 | 50,990 | 149.90 | 158.40 | 0.0321 | 3,021.9 | 3,161.2
of → +$83.94 | −$66.22 | 26.3
to → 157.00
worth → $8,542.50
· Worst change # → +$561.46
`;
const TRUE_THEN = `
 → $14,169 | +0.52% | $14,168.73 | +$297.50 | $14,466.23 | −$535.50 | $13,633.23 | −$145.10 | $14,023.63 | −$16.93 | $14,151.80 | +$380.53 | $14,549.25 | 123.45 | $50,250 | $151.30 | $3,127.4 | 2,911.6 | 2911.6 | 56,000 | 52,000 | 0.01 | 49,500 | $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 50,250 | 3,127.4
# BTC → 0.085 | 0.0297 | 0.17 | $8,542.50 | 0.11 | 0.0099
# ETH → 0.0121 | 0.2227 | 0.4 | 0.3026 | 0.0321 | $100.39 | +$1.97 | +2.00% | $90 | +11.98% | 0.159 | 1.4 | 0.0221 | 0.01 | 0.1555 | 1.0124
# ETH · # → 1.0161 $3,177.85 | 0.159 $497.27
# SOL → 1.9731117 | 1.98 | 6.25 | $945.00 | −$28.75 | −2.95% | $844 | +11.98% | 11.5 | $3,479.90 | 0.6577039 | 3.3
# SOL · # → 9.59 $1,467.27
# above the mark price now → 4.4% | 0.5% | 1% | 2% | 3% | 5% | 11.4%
# above the price now → 12.4% | 5% | 10% | 15% | 25% | 50%
# away → 3.0% | −$17.96 | 2.6% | 10.9% | 61.5%
# below the mark price now → 1.5%
# below the price now → 7.4%
# free → $7,011.11
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10%
# if it only fills at # → −$18.15 155.87 | −$17.45 3,034.3
# of # BTC → 0.085 0.17
# opened at # → −$10.59 151.29 | −$10.27 3,127.5
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4
#h high → 50,990 | +$380.35 | 158.40 | −$215.22 | 3,161.2 | +1% | 3,158.7 | +$4.31
#h low → 48,620 | −$22.33 | 149.90 | −$19.61 | 3,021.9
. From your entry: → −$138.21 | +$575.40 | −$206.01 | +$208.21 | +$1,146.63
All it costs, fees included → $0.19 | $0.06 | $0.12
Amount: # → 0.01
Arrives → $120.00 | $249.00 | $100.00 | $99.00
At a price → 3,127.4 | 50,250
At auto-close → −$13.07
At or above → $1235 | +1.1% | +5.8% | +1% | +2% | +3% | +5%
At or below → 6.9%
At this price or better → 3,200.0
Auto-close → +2.6%
Auto-close covers → 3.3
Auto-sell → −$269.96 | −$30.40 | −$102.64 | −$53.28 | 47,100 | −$539.90 | 133.70 | −$40.43 | −$40.44 | 11.6% | −3.0% | −$280.59 | 3,064.9 | −$12.70
Auto-sell price: # → 3,033.6
Auto-sell, a price: # → 3033.6
Available → $7,011.11 | $7,862.93 | $6,977.02 | $6,711.77 | $6,961.11 | $6,611.61
Available after → $6,911.33 | $6,939.74
BTC bought → −$63.93 | −$66.22
BTC · Entry → 48,700
Bid → 3,127.3 | −1% | 3,096.1 | −$7.85
Change stop at # → 157.00
Current exits → −$172.19 | +$122.15 | −5%
Dollars in trading → $12,345.67 | $12,343.24 | $12,047.18 | $12,445.67 | $12,245.67
Dollars in your wallet → $778 | $717.17 | $597.17 | $779.68 | $617.17 | $816.17
Est. round trip → $0.57 | $0.62
Estimated gain from now, including the exit fee → +$972.26
Estimated loss from now, including the exit fee → −$156.10 | −$132.13
Ethereum → +$1.97 | +2.0% | 0.0321 | 2,792.8 | $90 | +11.98% | 0.7% | +2.00% | 3,127.4 | $100.39
Ethereum fell # or more within a day on none of the last ~. → 3.3% | 7.3% | 3.0%
Fee → $1.00 | −$1.00 | $1.54 | $3.73 | $2.01 | $2.35 | $0.48 | $2.17 | $6.62 | $3.84 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $2.20 | $0.60 | $2.33
Fees → −$15.47 | −$3.73 | −$3.98 | −$1.54 | −$4.62 | −$13.18 | −$7.71 | $0.00 | −$2.93
Free to use → $7,011.11 | $7,862.93 | $6,977.02 | $6,711.77 | $6,961.11 | $7,021.11
Free to use after → $7,862.93
From now: → −$70.00 | +$117.50
From the mark price now → +4.4% | +11.4% | −1.5%
From the price now → +3.5% | −7.4% | +12.4%
From your entry → −$138.21 | +$575.40 | −$206.01 | +$208.21 | +$1,146.63 | 149.20 | 48,700 | +$1,231.58 | +$127.19
If it fires, your SOL makes → −$1.09
If it gets there, you make → +$186.63
If it gets there, your SOL makes → +$186.63
If the auto-sell fires, # → −3.0% | −$17.96
In a day → −$3.44 | +$2.82 | −$17.22 | +$14.11 | −$98.17 | +$119.85 | −$294.20 | +$240.98 | −$32.55 | +$26.66
In a week → +$0.32 | +$6.52 | +$1.61 | +$32.60 | −$226.89 | −$11.21 | +$27.51 | +$556.97 | +$3.04 | +$61.61 | +6.38%
In at # → 48,700 | 149.20
In this trade → $513.72 | $563.72 | $503.72
In your wallet, coins and dollars → $817.56 | $867
It brings, fees included → +$129.31 | −$52.06
It was → $10,803.71
It was then → $14,168.73
Leverage → 1× | 2× | 3× | 5× | 10× | 20×
Limit → 3,200.0 | 8×
Liq. # → 10,822 | 167.97
Liquidation → 19,344 | 167.86 133.48 | 167.86 | 133.48 | 20,321 | 19,344 14,797 | 14,797 | 169.98 | −$432.92 | 10.9% | −$280.59
Liquidation of all of it → 168.76
Liquidation then → 167.86 | 169.98 | 167.43
Liquidation then # away → 12.3% | 15% | 20% | 30% | 50% | 10.7%
Loss → 25% | 50% | 75% | 0.5% | 1% | 2%
Margin → $513.72
Margin + fee → $99.50 | $0.28 | $71.09 | $488.76 | $0.27
Only you have the key → $817.56
Open P&L → −$184.30 | +$215.20
Position at price → −5%
Price change · # at # estimated # → −5% 47,738, −$308.49
Price change · # at #, estimated # → −5% 143.74 +$122.15 | −5% 2,971.0 −$12.70
Price of one → 160.00
SOL → 25% | 50% | 75% | 0.045% | 0.015% | 0.055% | 0.025% | 151.30 | −3.07% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | +$0.50 | $945.00
SOL moved up at least # from the daily open on # of the last # complet → 2.01% 0 89 2.01% 0 89
SOL · Price → 149.20 | 140.00
Sells → 9.59
Short → $3,480 | 7× | 158.00 | 140.00 | 0.11 | −$66.22 | −$48.30 | −9.9%
Size → 0.085 | 5.75 | 0.17 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
Size step → $497.48 | $499.26 | $486.33
Solana → −$28.75 | −3.0% | 6.25 | 135.02 | $844 | +11.98% | 8.2231 | $1,243.33 | 6.7% | −3.07% | 151.20 | $945.00 | −2.95% | 151.30 | −3.1%
Spread # · Slippage # · Both fees # → $0.02 $0.00 $0.55 | $0.07 $0.00 $0.55 | $0.03 $0.00 $0.53
Target → +$443.65 | +$887.31 | +$59.88 | 55,500 | 3% | 5% | 8% | 12% | +$1,146.63
Target, not set yet → +$258.12
The exchange then closes it by force at → 169.98 | 167.43
Today → −$2.90
Try #k, # or =#/# · Drag to adjust → 2 0.5% 1000 3 | 154.33 | 3064.9
What happened, newest first → +$10.33
What is left, at its stop # from now → 47,100, | −$269.96
With this order → −$308.49 | −5% | −$12.70
Worst price → 50,502 | 150.54 | 3,143.1
Worth → $4,466.70 | $4,271.17 | $870.03 | $8,670.00 | $12,022.46 | $6,960.26 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86 | $4,271.25 | $3,480.13 | $875.00 | $5,171.10
Year → −20% | $14,168.73 | +$498.77 | $13,290.67 | +$71.52
Yesterday → +$80.05
You can use # → $7,011.11 | $25 | $100 | $500 | $1,000 | $5,000 | $6,829.86
You get → $479.88
You get about → $302.21 | $874.52 | $1,062.23
You get about, after fees → $874.52 | $1,062.23
You get at least → $300.71 | $479.88
You pay at most → $99.99
You sell: # → 0.01
Your coins → −$105 | +$125 | +$76.02 | +$69.10 | +$74.95 | +$78.03 | −$104.54 | −$209.76 | −$134.47
Your trades → −$268 | +$512 | +$491.66 | +$445.66 | −$267.97 | +$527.77 | −$135.35
for a loss of about → $39.56
from now, at # → 47,100 | 55,500 | 158.00 | 140.00
in #h → +$498.77 | +3.65% | +$499 | 6.25 | 48,620 | 50,990 | 149.90 | 158.40 | 0.0321 | 3,021.9 | 3,161.2
of → +$83.94 | −$66.22 | 26.3
to → 157.00
worth → $8,542.50
`;
const TRUE_LATER = `
 → $13,637 | $13,636.96 | −$45.00 | $13,591.96 | +$316.00 | $13,952.96 | −$470.14 | $13,166.82 | −$605.47 | $13,031.49 | 1.2 | $50,250 | $151.30 | $3,127.4 | 6.25 | 154.22 | 3,189.9 | 143.74 | 152.06 | 16.59 | 45,225 | 51,255 | 154.33 | 158.76 | 148.18 | $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 144.2 | 50,250 | 3,127.4
 · Stop / target → 144.20
# # won → 4, 1 | 1, 1 | 1, 0 | 26, 15
# BTC at # → 0.085 50,250 | 0.17 47,100 | −$279.64 | 0.17 48,700 | 0.11 47,010
# BTC at # · fee # → 0.17 48,700 $3.73 | 0.17 47,100 $3.60 | −$275.60 | 0.11 46,450 $2.29 | 0.11 47,010 $2.33 | −$63.93
# BTC · # → 0.05733 $2,880.78
# BTC, # → 0.05733 −$118.01 | 0.03228 −$118.01
# ETH → 0.0121 | 0.0321 | $100.39 | +$1.97 | +2.00% | 0.95 | 1.9 | $5,942.06 | 1.4 | 19.1075 | $59,754.88
# ETH at # → 1.9 3,301.5 | 0.15 3,127.5 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7
# ETH, # → 1.9 $5,942 | −$330.79 | −42.2%
# SOL → 1.9731117 | 7.5 | 1.98 | 6.25 | $945.00 | −$28.75 | −2.95% | $4,539.00
# SOL at # → 30 140.25 | 23 151.30 | 1.98 151.22 | 23 151.3 | −$51.48 | 23 149.2 | 23 149.20
# SOL at # · fee # → 30 140.25 $1.89
# SOL open, # → 30 5× | 151.30 | −3.07%
# SOL, # → 30 $4,539 | +$331.50 | +39.4% | 30 $4,539.00
# USDC → 73.4 | 146.25
# USDC available in trading → $7,000.55
# arrived in your wallet → $60.50
# at # → 30 140.25 | −$1.89 | 23 149.20 | −$1.54 | 23 151.30 | −$49.87 | 1.9 3,301.5 | −$2.82 | 40% 144.20 | 23 151.3 | −$51.48 | 0.17 47,100 | −$279.64 | 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450 | 1.5 2,366 | −$53.20 | 1.5 2,400 | 3.5 2,439 | +$74.80 | 3.5 2,417 | 1.5 2,457 | +$32.30 | 1.5 2,434 | 1.5 2,411 | −$62.20 | 1.5 2,451 | 3.5 2,493 | +$85.30 | 3.5 2,468 | 1.5 2,511 | +$36.80
# away → 3.0% | 10.8% | 21.7%
# below now → 11.6% | 4.7%
# can go → $717.17 | $7,000.55
# can leave now → $7,818.11
# didn’t leave trading → $88.80
# done → 0.4 | 3,310.0 | 5.8%
# earlier → +$287.60
# ended, # won → −$345.86 | −$51.48 | +$471.04
# ended, ~ → −$51.48
# fee → $1.89 | $2.82 | $1.54 | $3.73 | $1.97 | $2.29 | $1.10
# if it only fills at # → −$1,279.55 51,767
# in fees in the last ~ → −$26.35
# is on its way to somebody → $146.25 | 1.2
# losing trade, # together → 1 −$330.79
# of # SOL → 1.2 30
# of # SOL, at # → 12 30 144.20
# of # filled → 0.4 1.9
# of everything you have → 6.9% | $945.00 | −$28.75 | −2.95% | 0.8% | $100.39 | +$1.97 | +2.00%
# of it can leave now → $7,818.11
# open → +$0.71
# open trades, # together → 2 +$0.71
# opened at # → −$744.48 50,249
# to trading → $73.40
# to ~ → $146.25
# went into your SOL long. → $50.00
# winning trade, # together → 1 +$331.50
#h high → 50,990 | +1% | 50,753 | −$568.21 | 158.40 | +$539.99 | 3,161.2 | −$272.70
#h low → 48,620 | 149.90 | +$285.13 | 3,021.9 | −$537.22
, # in fees → $2.00 | $1.00
, # of equity, if that auto-sell fills. → 7%
, # of equity. → 6.3%
, # of equity. That liquidates you. → 12%
, # went out → $146.25
, for → 40%
, since you got in → +$592.50 | −$793.63 | −$137.10
. From your entry: → +$217.51
Add # of margin to your SOL long. The exchange then closes it by force → $50 169.98 167.86
After reserve → $7,432.10
All of it → $11,801.00 | $11,800.30
All of it now → +$329.61
All your money → $13,636.96
All your places together → $13,636.96
Amount → $73.40 | −$147.25 | $100 | $500 | $1,000 | $5,000 | 25% | 50% | 75%
Ask → 50,251
At auto-close → −$920.37
At market, at least # → 49,998
At the target, # → −6.4%
At worst → −$1,350 | −$1,350.06 | −$4,409.46 | −$846.41 | −$2,183.30
Auto-close → −0.1% | 51,255 | −$920.37
Auto-close price: # → 52,793
Auto-sell → −$31.11 | 133.70 | −$40.43 | 144.20 | −$40.44 | 11.6% | −2.2%
Auto-sell # · from now → 150.00 | −$31.11
Auto-sell at #, estimated → 144.20 | 3,010.0 | −$30.40 | 2,800.0 | −$53.28
Auto-sell at #, estimated from now → 150.00 | −$31.11
Auto-sell for a part → 144.20 | 4.7%
Available → $7,432.10 | $7,382.10 | $7,011.11 | $7,209.04
BTC cost you most: # → −$346.00
BTC long #, ending not known → −$279.64
BTC long, ~ → −$279.64
BTC sold → −$275.60
BTC trades → −$346.00
BTC · Amount → −$0.14 | −$275.60 | −$0.15 | −$0.16 | −$3.73 | −$63.93 | −$2.29
BTC · At stop → −$12.99
BTC · Margin → $499.97
BTC · Price → 47,800
BTC · Size → 0.05 | 0.0099
Behind trades → $1,650.56
Behind your open positions → $1,650.56
Best and worst → −$66.22 | −$280 | −$51.48 | +$137.80 | −$116
Bid → 50,249 | −1% | 49,748 | +$312.70 | −2.5% | 48,994 | +$841.64
Bitcoin fell # or more within a day on none of the last ~. → 6.7%
Bitcoin rose # or more within a day on none of the last ~. → 3.5%
Booked since ~ → −$346.00 | −$53.97 | +$468.22
Brought, all costs inside → +$83.94 | −$51.48 | −$66.22
Buy # → 2.35 | 141.70 | 6.3% | 0.05 | 47,800 | 4.9% | 0.6 | 2,951.3 | 5.6%
Buy # BTC → 0.05 | 47,800 | 4.9%
Buy # ETH → 0.6 | 2,951.3 | 5.6%
Buy # SOL → 2.35 | 141.7 | 6.3% | 141.70
Buy limit → 47,800 | −5% | 47,738 | +$1,722.75 | 2,951.3 | −$665.38
By its price → −$272.00 | +$87.92 | −$61.60
Can leave now → $7,000.55 | $12,746.00 | $7,818.11 | $7,000 | $817 | $817.56
Changed what you have by → $0.00 | −$147.25
Close # of ETH → 25% | −$83.57
Close # of your # SOL long at market, at no less than #. At the price  → 7.5 30 149.78 $82.17 150, 144.2
Close # positions at market: ETH long # and SOL long #. At the prices  → 2 1.9 30 $10.26 1 47,800
Close part of SOL → +$82.17
Closed → −$51.48
Closed, whole or in part → −$293.98 | +$87.92 | −$51.00 | +$141.52 | −$61.60
Coins → $945.00 | 6.9%
Costs covered → 140.40 | +$50.10 | 3,304.9 | +$0.18
Cross · # → 1× | 8×
Current exits → +$110.22 | −5% | −$633.88
Day by day. Enter shows what happened on it · Today, # → −$334.08
Dec → $0.00
Dismiss: SOL auto-sell only covers #. Its worst day this year would co → 40% $102
Dollars → 92.3% | $717.17 | $12,591.57 | $11,801.00
Dollars in trading → $11,801.00 | $11,502.51 | $11,802.20 | $11,799.80
Dollars in trading then → $11,551.00
E → −$330.79 | −$318.56
ETH buy at #, BTC buy at # SOL coin, buy at # → 2,951.3 47,800, 141.70
ETH buy at #, BTC buy at # SOL coin, buy at #, SOL coin, stop at # → 2,951.3 47,800, 141.70 133.70
ETH fell to # → 3,150
ETH has no auto-sell. # lower · Liquidation: → 10.8% | −$640.02
ETH has no auto-sell: # at worst, if it falls #. → $746.06 10.8%
ETH has no auto-sell: # at worst, if it falls #.,Everything # lower: a → $746.06 10.8% 20% $1,376, 12% 18 30 $828.78 21.7%
ETH is nearest: its price has to fall # → 10.8%
ETH long → −$330.79 | $742.76
ETH long # → 8× | −$330.79
ETH long #, at # → 8× 2,790.6
ETH long is open → $469.13
ETH long, # → $5,942.06 | 8×
ETH long, # so far · ETH long, # so far → −$330.79 −$330.79
ETH long, ~ → +$137.80 | +$127.30 | +$116.80 | +$106.30 | +$95.80 | −$116.20 | −$107.20 | −$98.20 | −$89.20 | +$83.94 | −$53.20
ETH made you #. Everything else together lost #. → $468.22 $399.37
ETH sell at # → 3,310.0
ETH · Amount → −$2.82 | +$85.91 | −$1.97 | −$52.10 | −$1.10 | +$75.90 | +$33.40 | −$61.10 | +$86.40 | +$37.90 | −$70.10 | +$96.90 | +$42.40 | −$79.10 | +$107.40 | +$46.90 | −$88.10 | +$117.90 | +$51.40 | −$97.10
ETH · Entry → 3,301.5
ETH · Filled → 0.4 | 1.9
ETH · Liquidation → 2,790.6 | 10.8%
ETH · Margin → $62.47 | $742.76
ETH · Open P&L / ROE → −$330.79 | −42.2%
ETH · Price → 2,951.3 | 3,310.0
ETH · Size → 1.9 | 0.6 | 0.159
ETH · Value → $5,942.06 | $497.27
ETHC · Price → 3,149.2
ETHC · Side → 25% | −$83.57
ETHC · Size → 0.475
Entry → 140.25 | 7.3% | 3,301.5 | 5.6% | +$47.40 | −$6.28 | 50,310
Equity → $11,801.00 | $11,800.30 | $11,794.75 | $11,577.94
Equity # → $11,780.92 | $11,766.22
Est. fee → $5.77
Estimated P&L → −$559.82
Ethereum → 0.0321 | 3,127.4 | +$1.97 | $100.39 | +2.00% | 0.8% | +2.0%
Everything # lower: at worst → 20% | −$1,376
Everything # lower: at worst about −⁠# # of equity. That liquidates yo → 20% $1,376, 12%
Everything you have → $13,636.96 | $13,636
Everything you’d have → $13,591.96 | −$45.00 | $13,952.96 | +$316.00 | $13,166.82 | −$470.14 | $13,031.49 | −$605.47
Everything, before fees → −$1,208 | +$1,094
Fee → −$1.00 | $1.89 | $1.57 | $2.82 | $0.63 | $5.77 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $1.00 | $2.01 | $1.54 | $0.60 | $2.33
Fee inside it → $1.00 | $0.03
Fees → −$26.35 | −$7.33 | −$3.98 | −$1.89 | −$4.62 | −$24.06 | −$7.71 | −$2.20 | −$74.75 | $0.00 | −$2.93
Fees and funding so far → −$1.89 | −$2.82
For futures → $11,801.00
Free → $7,000.55 | 51.3%
Free to use → $7,432.10 | $7,011.11 | $7,027.70 | $7,012.31
Friday ~ → +$32.30
Friday ~, #, no trade ended → $0.00
From entry → +$217.51
From trading → $60.50
From your entry → +$217.51
Funding → −$0.07 | −$0.52 | −$0.31 | $0.00 | +0.0017% | −$0.16
Funding, past ~ → −$0.07 | $0.00
Hyperliquid → $12,746.00
If Bitcoin falls #, nothing changes for you → 10% | 6.5% | 60%
If Bitcoin rises #, nothing changes for you → 5.0%
If ETH falls #, your ETH and your long cost about # together. → 10% $614
If Ethereum falls #, you lose # → 7.3% $470.14
If Ethereum goes to zero, you lose # → $704.23
If Ethereum rises #, you make # → 100% $1,625.25
If Solana falls #, you lose # → 14% $605.47 | 20% $787.99
If Solana rises #, you make # → 20% $1,096.80
If everything falls #, you lose # → 10% $1,207.88 | 25% $1,987.84
If everything goes to zero, you lose # → $4,214.00
If the auto-close fires, # → −0.1%
If your buy of # SOL at # fills → 2.35 141.70 | −$27.50 | −$48.74
If you’re wrong there, → 1%
In a day → −$156.32 | +$128.05 | −$32.55 | +$26.66
In a week → +$14.62 | +$295.94 | +$3.04 | +$61.61 | +6.38%
In at → 140.25 | 149.20 | 3,301.5 | 3,127.7 | +2.0% | 48,700 | −1.4% | 46,450 | −1.2%
In at # → 3,301.5 | 140.25
In this trade now → $907.80
In trading → 6.25 | $945.00 | −2.95% | $11,801.00
Isolated · # → 5×
It brings → +$82.17 | −$10.26
It brings, fees included → +$13.14
It cost so far → −$1.89 | −$2.82
It made → −$51.48
It was under the smallest amount and doesn’t come back → +$3.20
Keep ETH: # → 1.9
Kept back → $3,149.89 | 23.1%
Kept by Hyperliquid → $1.20 | $12,746.00
Kept by: Hyperliquid → $12,746.00
Leverage → 1× | 2× | 3× | 5× | 10× | 20× | 40× | 0.89×
Liq. → 10.8%
Liquidation → 118.40 118.43 | 118.40 | 118.43 | 167.86 | 169.98 | −$345.90 | 21.7% | 2,790.6 | −$934.63 | 10.8%
Long → $5,942 | $4,539 | 0.17 | −$279.64 | +$331.50 | +39.4% | 1.4 | +$83.94 | 1.5 | −$53.20 | 3.5 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20 | −$330.79 | −42.2% | +$106.30 | +$45.80 | −$89.20 | +$116.80 | +$50.30 | −$98.20 | +$127.30 | +$54.80 | −$107.20
Long #, ~: # → 1.5 −$116.20 | 1.5 +$59.30 | 3.5 +$137.80 | 1.5 −$107.20 | 1.5 +$54.80 | 3.5 +$127.30 | 1.5 −$98.20 | 1.5 +$50.30 | 3.5 +$116.80 | 1.5 −$89.20 | 1.5 +$45.80 | 3.5 +$106.30 | 1.5 −$80.20 | 1.5 +$41.30 | 3.5 +$95.80 | 1.5 −$71.20 | 1.5 +$36.80 | 3.5 +$85.30 | 1.5 −$62.20 | 1.5 +$32.30 | 3.5 +$74.80 | 1.5 −$53.20 | 1.4 +$83.94
Made by your trades since ~ → −$320.85
Margin + fee → $35,055.10 | $19.29 | $6,693.08 | $32.71
Margin used → 14.0%
Mark → +5% | 50,250 | 151.30 | +$327.11 | 3,127.4 | −$336.88
Monday ~, #, no trade ended → $0.00
Money lands → +$73.40
Never worse than → 149.78
No target → −$330.79 | −42.2% | +$331.50 | +39.4%
Not credited: # → $3.20
Not moved: # to your wallet → $87.80
Nov → $0.00
Now → 151.30 | 3,127.4 | $7,432.10
Now it brings → −$83.57
Of everything you have → 6.9% | 0.8%
On its way → $73.40 | 0.6% | +$73.40
Only # of your # SOL long have an auto-sell, at #. → 12 30 144.2
Open P&L → +$331.50 | −$222.35 | +$0.71
Open since ~, ~ → +$329.61
Open trades → +$0.71
Order → 4.9%
Out at → 151.30 | 3,190.5 | 47,100 | 47,010
Price change · # at # estimated # → −5% 47,738, +$1,722.75
Price change · # at #, estimated # → −5% 143.74 +$110.22 | −5% 2,971.0 −$633.88
Price now → 151.29 | 3,127.5 | 50,251 | 151.21 | 2,973.8 | 50,250 | 151.30 | 3,127.4
Price you get → 151.29
Ready → 3,149.2 | 0.475
S → +$331.50 | 149.50
SOL auto-sell only covers #. Its worst day this year would cost you #  → 40% $102
SOL auto-sell, # of it → 40% | 144.2 | 4.7% | 144.20
SOL bought → −$49.87
SOL long → +$331.50 | $907.80
SOL long # → 5× | 151.30 | −3.07% | +$331.50
SOL long #, at # → 5× 118.40
SOL long, # → $4,539.00 | 5×
SOL long, # so far · SOL long, # so far → +$331.50 +$331.50
SOL long, auto-sell at # → $144.2
SOL short #, ending not known → −$51.48
SOL short, ~ → −$51.48
SOL trades → −$53.97
SOL · Amount → −$1.89 | −$49.87 | −$0.07 | −$1.54
SOL · Distance → 24.2%
SOL · Entry → 140.25
SOL · Liquidation → 114.61 | 118.40 | 21.7%
SOL · Margin → $99.75 | $907.80
SOL · Open P&L / ROE → +$331.50 | +39.4%
SOL · Price → 144.20 | 141.70
SOL · Size → 2.35 | 3.28
SOL · Value → $4,539.00 | $496.30
SOL, ETH: # so far. Show them · SOL, ETH: # so far. Show them → +$0.71 +$0.71
SOL: # of # has no auto-sell: # at worst, if it falls #. → 18 30 $828.78 21.7%
Saturday ~ → +$74.80
Saturday ~, #, no trade ended → $0.00
Sell # → 1.9
Sell # ETH → 1.5 | 3,310 | 5.8% | 3,310.0
Sell limit → 3,310.0 | +$16.15
Short → 0.05733 | 0.11 | −$66.22 | −$51.48
Show older → $13,637
Size → 7.5 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
So far → +$331.50 | +39.4% | −$330.79 | −42.2%
Solana → 6.9% | 6.25 | 151.20 | −$28.75 | $945.00 | −2.95% | 8.2231 | $1,243.33 | −3.07% | 151.30 | −3.1%
Solana long # → 5× | 151.30 | −3.07%
Still open, at the price of now → +$331.50
Still open, counts on the day it ends → +$0.71 | −$318.56
Stop → 144.20
Stop here → −$768.71 | −$311.54
Sunday ~ → −$2.29 | −$53.20
Sunday ~, #, no trade ended → $0.00 | −$2.29
Take half → +$294.70
Take profit → +$587.97
Target → 3% | 5% | 8% | 12% | −6.4% | +1% | +2% | +3% | +5%
The auto-sell on SOL covers # of #. # lower · Liquidation: → 12 30 21.7% | −$677.40
The auto-sell on SOL covers # of #. # lower · Liquidation: about −⁠# b → 12 30 21.7% $677.40 $828.78 7%
The exchange keeps it back → $3,149.89
The exchange would then close this trade near #, before your stop at # → 167.15 144.2 | 167.8 144.2 | $16.59
The new short can't be opened, so nothing would be closed either: You  → $544.67 $500
The price since then → +$331.50 | −$330.79
The target would fire at once: the price is # now. → 151.3
The whole trade → −$51.48
This also closes your ETH long # now. → 1.9
This close alone → −$49.87 | +$85.91 | −$63.93
Thursday ~ → −$62.20
Thursday ~, #, no trade ended → $0.00
To liquidation from there → 26.0% | 3.8% | 8.9%
To trading → +$73.40
To ~ → −$147.25
Today → −$334.08 | −$0.36
Today, #, # of # won → −$334.08 0 2
Trades → $1,650.56 | 12.1%
Trades closed → −$293.98
Trading → $12,746.00 | −$24.35 | −$22.06
Trading account → $11,801.00 | $11,800.30
Trading made, ~ to today → −$320.85
Trading, can leave now → $7,000.55
Trading: # → $12,746.00
Tuesday ~ → +$36.80 | +$83.94 | −$3.89
Tuesday ~, #, no trade ended → $0.00
USDC on its way → +$73.40
USDC withdrawn → −$147.25 | −$88.80 | −$61.50
USDC · Amount → −$147.25 | −$88.80 | −$61.50 | +$2,814.40
Waiting for history → 50,250
Wednesday ~ → +$85.30 | −$2.82 | −$275.89
Wednesday ~, #, no trade ended → $0.00
What # could do → $4,539 | $945
What came out → −$279.64 | +$83.94 | −$66.22
What fits · → $7,432.10 | $500.00
What is left, at its stop # → 144.20
What it changed in all you have → −$147.25
When ETH falls to # close # of ETH → 3,150, 25%
With this order → +$1,722.75 | −5%
Withdrawals → −$2.00
Worst price · Est. fee → 149.78 | $0.63
Worth → $3,479.90 | $1,134.68 | $10,480.57 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86 | $4,271.25 | $181.55 | $4,466.70 | $875.00 | $5,171.10
Year → −20% | $13,636.96 | $12,746.00
You add to your long → 3,127.4 | +2.00%
You can use # → $7,432.10 | $7,653.45 | $7,910.10 | $100 | $500 | $1,000 | $5,000
You can use # in trading → $7,432.10
You earn when it falls → 50,250 | +2.53%
You have # → $13,636.96
You have # in dollars → $12,591.57
You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
You would have → $13,516.96
Your # SOL, after your stop at # sells # → 6.25 133.70 6.25 | −$109.38
Your # SOL, from now → 6.25 | +$55.00 | −$136.87
Your BTC trades lost # in all → $346.00
Your BTC trades lost # this month, costs inside → $346.00
Your ETH long has no auto-sell. A # fall costs about #. → 5% $297
Your ETH trades made # in all → $137.43
Your ETH trades made # this week, costs inside → $81.12
Your SOL trades made # in all → $277.53
Your auto-sell until now → 144.20 | 133.70
Your best trade: ETH long, # → +$137.80
Your buy at # fills on the way. → 2,951.3
Your buy of # SOL at # fills on the way. → 2.35 141.70
Your coins → −$118 | +$125 | −$117.75 | −$542.76 | −$200.98
Your futures trades made # before costs. Fees and funding took # of it → $141.52 $72.67 51%
Your last trade: SOL short, # → −$51.48
Your long # → 5× | +$907.80 | −$468.60 | −$629.88
Your long #, after your buy at # → 8× 2,951.3 | −$462.84
Your long #, after your buy at #, then closed by force → 8× 2,951.3 | −$603.84
Your long #, after your sell at # → 8× 3,310.0 | +$1,524.86
Your long #, worth # → 5× $4,539 | +$331.50 | 8× $5,942 | −$330.79
Your long #, ~ → 5× | 8×
Your long gets smaller → 151.30 | −3.07%
Your long, still open → −$330.79 | +$331.50
Your stop at # sells # SOL on the way. → 133.70 6.25
Your trades → −$1,090 | +$969 | −$1,090.13 | −$3,671.24 | −$1,786.86
Your trades are worth # times what lies in trading → 0.9
Your trades lost # last month, costs inside → $53.20
Your trades lost # this month, costs inside → $320.85
Your trades lost # this week, costs inside → $318.56
Your wallet → $817.56 | 6.0%
Your worst trade last month: ETH long, # → −$53.20
Your worst trade: BTC long, # → −$279.64
add → −$30.78
all fees inside → +$80.05 | −$334.08
at → 3,127.3 | $875.00 | 3% | 5% | 8% | 12% | 10% | 20% | 144.20 | 140.25 | 3,010.0
at # → 47,800 | 2,951.3 | 141.70 | 3,310.0 | 140.00 | 45,225 | 181.56 | 47,000 | 6,254.8 | 52,763 | 130.00 | 2,900.0 | 121.04 | 20,100
at worst, if it falls # → 21.7% | −$828.78 | 10.8% | −$746.06 | $828.78 | $746.06
best → −$66.22 | +$138
by its price, at worst → −$828.78 | −$746.06
close # → 25%
close it → $907.80 | $742.76
ending not known → +$83.94 | −$279.64 | −$66.22 | −$51.48
from now, at # → 150.00
held ~ → +$83.94 | −$51.48 | −$66.22
in at # → 140.25 | 3,301.5
long → −$330.79 | −42.2% | +$331.50 | +39.4% | 144.20 | 4.7% | 2,790.6 | 10.8% | 118.40 | 21.7% | −$279.64 | +$83.94 | −$53.20 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20 | +$106.30 | +$45.80 | −$89.20 | +$116.80 | +$50.30 | −$98.20 | +$127.30 | +$54.80 | −$107.20 | +$137.80 | +$59.30 | −$116.20 | 1.9
network fee → $1.00 | $146.25
no trade ended → $0.00 | −$2.29 | −$64.53 | +$80.05 | −$334.08
now → $13,636.96
of → −$345.86 | +$83.94 | −$51.48 | −$195.70 | −$117.70
of what you trade with → −$118.01
on its way → −$147.25
open trades, fees → −$7.45
put more in, or take some out → $907.80
short → −$51.48 | −$66.22
up to # → $5,942.06
worst → −$280 | −$116
worth → $6,060.81 | $4,629.90 | $4,590.00
~ should receive → $146.25
~, ~ to ~, ~, held ~ → −$279.64 | −$66.22
`;
const TRUE_CALM = `
 → $5,512 | $5,512.15 | +$35.00 | $5,547.15 | −$110.00 | $5,402.15 | 1.2 | $50,250 | $151.30 | $3,127.4 | 49,050 | 6.25 | 154.22 | 3,189.9 | 52,763 | 45,225 | 51,255 | 154.33 | 50,250 | 3,127.4
# BTC → 0.01 | 0.02 | $1,005.00 | 0.70113
# BTC already waiting → 0.02 | 0.0697
# BTC at # → 0.01 49,050 | 0.01 50,550 | 0.085 50,250
# BTC at # or better → 0.03 49,050
# BTC at # · fee # → 0.01 50,550 $0.23 | 0.01 49,050 $0.22
# BTC open, # → 0.02 1× | 50,250 | +2.53%
# BTC, # → 0.02 $1,005 | +$9.00 | +0.9% | 0.02 $1,005.00
# ETH → 0.0121 | 1.3534 | $4,232.49 | 0.428
# ETH at # → 0.15 3,127.5 | 0.5 3,088 | +$17.62 | 0.5 3,050
# ETH · # → 0.2134 $667.41 | 0.0167 $51.18
# ETH, # → 0.2134 −$52.61
# SOL at # → 12 152.40 | 1.98 151.22 | 12 152.4 | −$42.42
# SOL at # · fee # → 12 149.00 $0.80 | 12 152.40 $0.82 | −$41.62
# SOL · # → 5.46 $826.04 | 2.36 $357.09
# SOL, # → 5.46 −$52.61 | 2.36 −$52.61
# USDC → 41.5
# USDC available in trading → $4,256.40
# USDC available in your wallet → $250.75
# at # → 0.01 50,550 | −$0.23 | 0.01 49,050 | −$0.22 | 12 149.00 | −$0.80 | 12 152.40 | −$41.62 | 12 152.4 | −$42.42 | 0.5 3,088 | +$17.62 | 0.5 3,050
# can go → $250.75 | $4,256.40
# can leave now → $4,256.40
# done → 0.01 | 49,050 | 2.4%
# ended, # won → −$42.42 | +$17.62
# ended, ~ → −$42.42 | +$17.62
# fee → $0.22 | $0.23 | $0.80 | $0.69 | $5,512
# if it falls # → $100.50 10%
# if it only fills at # → −$153.59 3,221.7
# in fees in the last ~ → −$3.07
# in funding in the last ~ → $0.00
# in funding this week → $0.00
# of # → 0.01 0.03
# of # filled → 0.01 0.03 | −5% | −2% | −1% | +1% | +2% | +5%
# of # won → $0.00 | −$1.00 | −$0.23 | −$0.22 | +$17.62 | −$42.42
# of it can leave now → $4,256.40
# open → +$9.00
# open trade, # together → 1 +$9.00
# opened at # → −$89.43 3,127.3
# went into your SOL trade. → $50.00
# went out → $41.50
# winning trade, # together → 1 +$9.00
#h high → 50,990 | +$22.78 | 158.40 | 3,161.2 | +1% | 3,158.7 | −$68.28
#h low → 48,620 | −$32.20 | 149.90 | 3,021.9 | −5% | 2,971.0 | +$206.99
, # of equity. Its liquidation price isn’t known right now. → 1.9%
, since you got in → +$44.00 | −$101.00
After reserve → $4,256.40
All of it now → +$8.55
All your money → $5,512.15
All your places together → $5,512.15
Amount → −$42.50 | $100 | $500 | $1,000 | $5,000 | 25% | 50% | 75%
Ask → 151.31 | 3,127.5
At auto-close → −$110.53
At auto-sell from now · est. after fees → −$20.65
At auto-sell · after fees → −$52.00
At or below → 2.4% | −1.0% | −1% | −2% | −3% | −5% | −2.0%
Auto-close → +2.6% | 155.54 | 3,189.9 | −$110.53
Auto-close set at # → 152.20
Available → $4,256.40 | $4,758.61 | $4,081.87 | $4,096.40 | $2,763.12 | $4,031.43 | $4,186.40
Available after → $21.31
Available now # → $4,256.40
B → +$9 | −$1.45 | +$9.00
BTC buy at # → 49,050
BTC has no auto-sell. # lower: → 10% | −$100.50
BTC long → +$9.00 | $1,005.00
BTC long # → 1× | 50,250 | +2.53% | +$9.00
BTC long, # → $1,005.00 | 1×
BTC long, # so far · BTC long, # so far → +$9.00 +$9.00
BTC trades → −$0.45
BTC · Amount → −$0.22 | −$0.23
BTC · Entry → 49,800
BTC · Filled → 0.01 | 0.03
BTC · Margin → $499.97 | $1,005.00
BTC · Open P&L / ROE → +$9.00 | +0.9%
BTC · Price → 49,050
BTC · Rate → +0.0017%
BTC · Size → 0.02 | 0.03 | 0.0099
BTC · Value → $1,005.00 | $497.48
Behind trades → $1,005.00
Behind your open positions → $1,005.00
Best and worst → −$42.42 | +$17.62
Bid → 151.29 | 3,127.3 | −1% | 3,096.1 | +$37.59 | −2.5% | 3,049.2 | +$101.10
Bitcoin → +2.53% | 0.9× | 50,250 | +2.5%
Bitcoin long # → 1× | 50,250 | +2.53%
Booked since ~ → −$0.45 | −$42.42 | +$17.62
Buy # → 0.03
Buy # BTC → 0.02 | 49,050 | 2.4% | 0.03
Buy # BTC at market, at no more than #. It has no auto-sell. → 0.0297 50,502
Buy limit → 49,050 | −$15.00
By its price → −$40.80
Can leave now → $4,256.40 | $5,261.40 | $4,256 | $0 | $0.00
Changed what you have by → −$42.50
Close # of your # BTC long at market, at no less than #. At the price  → 0.01 0.02 49,747 $4.21 1
Close # position at market: BTC long #. At the prices now that makes a → 1 0.02 $7.97 1
Close all of your BTC long, # BTC, at # or better. Nothing closes unti → 0.02 51,000 $23.29 1
Closed → −$42.42
Closed, whole or in part → −$40.80 | +$19.00 | −$21.80
Closes → 0.01
Costs covered → 49,850 | $0.00
Current exits → −$67.48 | −5%
Day by day. Enter shows what happened on it · Today, # → −$0.22
Dec → $0.00
Dollars → 100.0% | $250.75 | $5,512.15 | $5,261.40
Dollars in trading → $5,261.40 | $5,261.11 | $4,962.91 | $5,260.20
Dollars in trading then → $5,011.40
Dollars in your wallet → $250.75 | $779.68 | $349.75 | $250.95
ETH long #, ending not known → +$17.62
ETH long, ~ → +$17.62
ETH · Amount → +$18.31 | −$0.69
ETH · Rate → +0.0017%
Entry → 49,800 | 0.9% | −$1.00 | 0.02 | 50,310
Equity → $5,261.40 | $5,261.11 | $5,260.83 | $5,260.99 | $5,260.55 | $5,191.40
Equity # → $5,241.32
Est. fee → $0.26 | $0.56 | $0.32 | $0.23
Est. round trip → $4.93
Estimated P&L → −$61.00
Estimated gain from now, including the exit fee → +$49.67
Estimated loss from now, including the exit fee → −$10.59
Ethereum → +2.00% | 0.7× | 3,127.4 | +2.0%
Everything you have → $5,512.15 | $5,512
Everything you’d have → $5,547.15 | +$35.00 | $5,402.15 | −$110.00
Everything, before fees → −$177 | +$121
Fee → −$1.00 | $0.22 | $0.23 | $0.82 | $0.28 | $0.26 | $0.56 | $0.39 | $0.32 | $0.83 | $0.14 | $1.00
Fee inside it → $1.00 | $0.03
Fees → −$4.45 | −$0.45 | −$1.62 | −$1.45 | −$3.07 | −$0.23 | −$1.38 | $0.00 | −$1.00
Fees and funding so far → −$0.45
Free → $4,256.40 | 77.2%
Free to use after → $5,260.83
Friday ~ → +$18.31
Friday ~, #, # of # won → +$18.31 1 1
Friday ~, #, no trade ended → $0.00
From your entry → 49,800 | +$58.22 | −$2.04
From your wallet to trading → $250.75
Funding, past ~ → $0.00
Hyperliquid → $5,261.40 | 95%
If Bitcoin falls #, you lose # → 10% $177.00 | 6.5% $106.00 | 60% $1,182.00
If Bitcoin rises #, you make # → 5.0% $50.25
If Ethereum falls #, nothing changes for you → 7.3%
If Ethereum rises #, nothing changes for you → 100%
If Solana falls #, nothing changes for you → 14% | 20%
If Solana rises #, nothing changes for you → 20%
If everything falls #, you lose # → 10% $177.00 | 25% $478.50
If everything goes to zero, you lose # → $1,986.00
If you’re wrong there, → 1%
In a day → −$34.61 | +$28.35
In a week → +$3.24 | +$65.53 | +6.38%
In at → 49,800 | 149.00
In at # → 49,800
In trading → $5,261.40
In your wallet → $250.75
In your wallet, coins and dollars → $250.75
Isolated · # → 1×
It brings → +$4.21 | +$23.29 | +$7.97
It brings, fees included → +$7.97
It cost so far → −$0.45
It made → −$42.42
Keep BTC: # → 0.02
Kept by: Hyperliquid → $5,261.40
Kept by: Only you → $250.75
Leverage → 1× | 2× | 3× | 5× | 10× | 20× | 0.19×
Limit → 51,000 | 3,200.0 | 8×
Liq. # → 6,147.5
Liquidation → 13,569
Long → 1× | $1,005 | 0.2134 | 2.36 | +$9.00 | +0.9% | 0.5 | +$17.62
Lost # since ~, past the # limit you set. Closing still works. → $31.45 $25
Made by your trades since ~ → −$26.25
Margin + fee → $34,055.14 | $19.29 | $4,232.76 | $2.33
Margin used → 19.1%
Mark → +5% | 50,250 | +$7.99 | 151.30 | 3,127.4
Monday ~ → −$1.00
Monday ~, #, no trade ended → $0.00 | −$1.00
No target → $503 | +$4.21 | +$9.00 | +0.9%
Nov → −$0.69 | +$18.31 | +$17.62
Now → 50,250 | $4,256.40
Only you → $250.75 | 5%
Only you have the key → $250.75
Only you hold it → $250.75
Open P&L → −$61.00 | +$9.00
Open since ~, ~ → +$8.55
Open trades → +$9.00
Out at → 152.40
Price change · # at # estimated # → −5% 47,738, −$67.48
Price change · # at #, estimated # → −5% 2,971.0 +$206.99
Result → −$28.26
SOL → 151.20 | −3.07% | 25% | 50% | 75% | 0.045% | 0.015% | 0.055% | 0.025% | 151.30 | 1.1 | +6.4% | +3.8% | −29% | 2.8% | +$0.50
SOL cost you most: # → −$42.42
SOL short #, ending not known → −$42.42
SOL short, ~ → −$42.42
SOL trades → −$42.42
SOL · Amount → −$41.62 | −$0.80
SOL · At stop → −$12.98
SOL · Distance → 97.5%
SOL · Liquidation → 3.78
SOL · Margin → $498.76
SOL · Rate → −0.0021%
Saturday ~, #, no trade ended → $0.00
Sell if the mark price falls to → 2% | 3% | 5% | 8% | 12%
Sending from trading costs # and takes ~ → $1.00 | 1.2
Set your leverage in ETH to #x, cross margin. Buy # ETH with # orders  → 4 0.3026 3 2,900 3,050 2,800 | 3,050.0 | 0.0984
Short → 5.46 | −$42.42
Size → 0.01 | 0.02 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
So far → +$9.00 | +0.9%
Solana → −3.07% | 1.1× | 151.30 | −3.1%
Solana fell # or more within a day on none of the last ~. → 14.1%
Solana rose # or more within a day on none of the last ~. → 5.8% | 2.6%
Spread # · Slippage # · Both fees # → $0.27 $0.00 $4.66
Still open, at the price of now → +$9.00
Still open, counts on the day it ends → +$9.00
Stop here → −$58.97
Sunday ~, #, no trade ended → $0.00
Take half → +$21.64
Take profit → +$42.97
The price has to go → 2.4%
The price since then → +$9.00
The whole trade → −$42.42
This also closes your BTC long # now. → 0.02
This close alone → −$41.62
Thursday ~ → −$42.42 | −$0.69
Thursday ~, #, # of # won → −$42.42 0 1
Thursday ~, #, no trade ended → −$0.69 | $0.00
To ~ → −$42.50
Today → −$0.22
Today, #, no trade ended → −$0.22
Trades → $1,005.00 | 18.2%
Trades closed → −$21.80
Trading → $5,261.40 | −$2.07 | −$0.45
Trading made, ~ to today → −$26.25
Trading, can leave now → $4,256.40
Trading: # → $5,261.40
Tuesday ~ → −$0.23
Tuesday ~, #, no trade ended → $0.00
USDC withdrawn → −$42.50
USDC · Amount → −$42.50
Waiting for history → 3,127.4 | 151.30
Waiting for the network’s fee → $250.75
Waits for its price → 50,250 | +2.53%
Wednesday ~ → −$0.22
Wednesday ~, #, no trade ended → $0.00
What # could do → $1,005
What came out → −$42.42
What fits · → $4,256.40 | $500.00
What happened, newest first → $0.00
What it changed in all you have → −$42.50
With this order → +$206.99 | −5%
Withdrawable → $4,256.40
Withdrawn → −$42.50
Worst price · Est. fee → 49,747 | $0.28 | 3,143.1 | $0.39 | 50,502 | $0.83
Worth → $1,828.80 | $502.49 | $1,020.00 | $1,004.98 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86 | $4,271.25
Year → −20% | $5,512.15 | $5,261.40
Yesterday → −$0.23
Yesterday, #, no trade ended → −$0.23
You can use # → $4,256.40 | $100 | $500 | $1,000 | $5,000 | $4,550.70
You can use # in trading → $4,256.40
You earn when it falls → 151.30 | −3.07%
You got in at → 49,800
You have # → $5,512.15
You have # in dollars → $5,512.15
You lost # today. Your own limit is #. → $31.45 $25
You need ETH on Base Sepolia for the network’s fee → $250.75
You would have → $5,511.86
Your BTC long has cost you # so far → $0.45
Your BTC long has no auto-sell. A # fall costs about #. → 5% $77
Your BTC position went from long # to long #. → 0.17 0.02
Your BTC trades lost # this month, costs inside → $0.45
Your BTC trades made # in all → $8.55
Your ETH trades made # in all → $17.62
Your SOL trades lost # in all → $42.42
Your best trade this month: SOL short, # → −$42.42
Your best trade: ETH long, # → +$17.62
Your buy at # fills on the way. → 49,050
Your coins → $0 | $0.00
Your last trade: SOL short, # → −$42.42
Your long # → 1× | +$50.25
Your long #, after your buy at # → 1× 49,050 | −$177.00 | −$106.00 | −$1,182.00
Your long #, worth # → 1× $1,005 | +$9.00
Your long, still open → +$9.00
Your trades → −$177 | +$121 | −$177.00 | −$1,986.00 | −$478.50
Your trades are worth # times what lies in trading → 0.2
Your trades lost # on Monday, costs inside → $1.00
Your trades lost # this month, costs inside → $43.87
Your trades lost # this week, costs inside → $1.45
Your trades lost # yesterday, costs inside → $0.23
Your trades made # last month, costs inside → $17.62
Your wallet → $250.75 | 4.6%
Your wallet, can leave now → $0.00
Your wallet: # → $250.75
Your worst trade last month: ETH long, # → +$17.62
Your worst trade: SOL short, # → −$42.42
add → −$43.00
all # BTC → 0.02
all fees inside → +$18.31 | −$42.42
at → 3,127.3 | 3% | 5% | 8% | 12% | 10% | 20% | 49,800 | 47,900
at # → 49,050 | 45,225 | 181.56 | 47,000 | 6,254.8 | 52,763 | 130.00 | 2,900.0 | 121.04 | 20,100
close it → $1,005.00
closed → $1.00
ending not known → +$17.62 | −$42.42
if it falls # → 10% | −$100.50 | $100.50
long → +$9.00 | +0.9% | +$17.62 | 0.02
no trade ended → −$42.42
now → $5,512.15
of → −$42.42 | +$17.62
of what you trade with → −$52.61
only you hold it → $250.75 | 5%
open trades, fees → −$1.45
short → −$42.42
up to # → $1,005.00
worth → $1,025.10
you can lose about # if it falls # → $100.50 10%
~ received # → $41.50
~, ~ to ~, held ~ → −$42.42
`;
const TRUE_EMPTY = `
 → $0 | $0.00 | +3.5% | −6.7% | +5.8% | −7.3% | −14.1% | 1.2 | $50,250 | $151.30 | $3,127.4 | 6.25 | 154.22 | 3,189.9 | 45,225 | 51,255 | 154.33 | 50,250 | 3,127.4
# USDC available in trading → $0.00
# USDC available in your wallet → $0.00
# can go → $0.00
# free → $0.00
# if it only fills at # → −$1,279.55 51,767
# in funding in the last ~ → $0.00
# in funding this week → $0.00
# of it can leave now → $0.00
# open → $0.00
# opened at # → −$744.48 50,249
# went into your SOL trade. → $50.00
#d → $0.00
#h high → 50,990 | +1% | 50,753 | −$568.21 | 158.40 | 3,161.2
#h low → 48,620 | −5% | 47,738 | +$1,722.75 | 149.90 | 3,021.9
After reserve → $0.00
All your money → $0.00
All your places together → $0.00
Ask → 50,251 | 151.31 | 3,127.5
At auto-close → −$920.37
At market, at least # → 49,998
At the target, # → −6.4%
Auto-close → −0.1% | +2.6% | 51,255 | −$920.37 | 155.54 | 3,189.9
Auto-close price: # → 1.2 | 52,793
Auto-sell # away → 1% | 2% | 5% | 10%
Available after → −$35,251.87
Available now # → $0.00
BTC · Rate → +0.0017%
Bid → 50,249 | −1% | 49,748 | +$312.70 | −2.5% | 48,994 | +$841.64 | 151.29 | 3,127.3
Bitcoin → +2.53% | 0.9× | 50,250 | +2.5%
Bitcoin fell # or more within a day on none of the last ~. → 6.7%
Bitcoin rose # or more within a day on none of the last ~. → 3.5%
Can leave now → $0.00 | $0
Dec → $0.00
Dollars in your wallet → $779.68 | $0.00 | $99.00 | $0.20
ETH · Rate → +0.0017%
Equity # → −$20.09
Estimated loss on # of Bitcoin → $100
Ethereum → +2.00% | 0.7× | 3,127.4 | +2.0%
Everything you have → $0.00 | $0
Everything, before fees → $0
From your wallet to trading → $0.00
Hyperliquid → $0.00 | 0%
If Bitcoin falls #, nothing changes for you → 10% | 6.5% | 60%
If Bitcoin rises #, nothing changes for you → 5.0%
If Ethereum falls #, nothing changes for you → 7.3%
If Ethereum rises #, nothing changes for you → 100%
If Solana falls #, nothing changes for you → 14% | 20%
If Solana rises #, nothing changes for you → 20%
If everything falls #, you make # → 10% $0.00 | 25% $0.00
If everything goes to zero, you make # → $0.00
If the auto-close fires, # → −0.1% | +2.6%
In the last ~ → $0.00
In your wallet, coins and dollars → $0.00
Isolated · # → 1×
It is → $0.00
It was → $0.00
Kept by Hyperliquid → $0.00
Kept by: Hyperliquid → $0.00
Kept by: Only you → $0.00
Leverage → 1× | 2× | 3× | 5× | 10× | 20× | 40×
Made by your trades since ~ → $0.00
Margin + fee → $35,232.49 | $19.38
Margin used → $0.00
Now → $0.00
Only you → $0.00 | 0%
Only you have the key → $0.00
Only you hold it → $0.00
Open P&L → $0.00
Price change · # at # estimated # → −5% 47,738, +$1,722.75
SOL → 151.20 | −3.07% | 25% | 50% | 75% | 0.045% | 0.015% | 0.055% | 0.025% | 151.30 | 1.1 | +6.4% | +3.8% | −29% | 2.8% | +$0.50
SOL · Rate → −0.0021%
Solana → −3.07% | 1.1× | 151.20 | −2.95% | 151.30 | −3.1%
Solana fell # or more within a day on none of the last ~. → 14.1%
Solana rose # or more within a day on none of the last ~. → 5.8% | 2.6%
Target → 3% | 5% | 8% | 12% | −6.4% | +1% | +2% | +3% | +5%
Today → $0.00
Today, #, no trade ended → $0.00
Trades closed → $0.00
Trading → $0.00
Trading today → $0.00
Trading, can leave now → $0.00
Trading: # → $0.00
Waiting for history → $10.64
What happened, newest first → $0.00
What you do shows up here. → $0
With this order → +$1,722.75 | −5%
Withdrawable → $0.00
Year → $0.00
You are up # in ~ → $0.00
You can use # → $0.00 | $100 | $500 | $1,000 | $5,000
You can use # in trading → $0.00
You earn when it falls → 50,250 | +2.53% | 151.30 | −3.07%
You have # → $0.00
You have # in dollars → $0.00
You have now → $0.00
You made # since ~ → $0.00
You need # more in your trading account for this size. → $175.38 | $160.32 | $300.81 | $225.19 | $51.20 | $35,074.38
You paid in ~ → $0.00
Your coins → $0 | $0.00
Your open trades → $0.00
Your trades → $0 | $0.00
Your trades made # on Monday, costs inside → $0.00
Your trades made # this month, costs inside → $0.00
Your trades made # this week, costs inside → $0.00
Your trades made # yesterday, costs inside → $0.00
Your trading account, in ~ → $0.00
Your wallet → $0.00
Your wallet, can leave now → $0.00
Your wallet: # → $0.00
at the end → $0.00
can leave now → $0
from → $10
in #h → $0.00 | 48,620 | 50,990 | 149.90 | 158.40 | 3,021.9 | 3,161.2
only you hold it → $0.00 | 0%
~, ~ UTC → $0.00
· #d → $0.00
`;
const TRUE_PART = `
 → +3.5% | −6.7% | +5.8% | −7.3% | −14.1% | −$569.50 | −$200.10 | +$489.90 | $14,108 | $14,108.23 | $14,405.73 | $13,538.73 | $13,963.13 | −$7.30 | $14,100.93 | +$357.40 | $14,465.63 | $13,572.73 | $14,091.30 | $12,643.17 | $11,776.17 | $12,200.57 | $12,338.37 | $12,726.20 | $13,599.23 | $14,161.43 | $14,526.13 | $11,810.17 | $12,328.74 | $13,351 | $13,351.17 | $13,648.67 | $12,815.67 | $13,206.07 | −$9.63 | $13,341.54 | $13,731.70 | −$439.36 | $13,197.60 | −$775.87 | $12,861.09 | −$67.00 | $5,445.15
 · High → 151.30 | 152.36 | 146.31 | 138.74
 · Low → 151.30 | 147.67 | 145.10 | 143.58 | 140.56 | 132.99 | 125.43 | 126.94
# BTC · # → 0.03228 $1,622.10 | 0.06625 $3,329.00
# BTC, # → 0.06625 −$136.36 | 0.0373 −$136.36
# SOL that could be read → −$132.50 | −$189.00 | 6.25 | +$189.00
# USDC → $6,543.21
# above the mark price now → 10% | 15% | 25% | 50%
# away → 1.9% | 4.5%
# below the mark price now → 2% | 3% | 8% | 12% | 1% | 5%
# can leave now → $6,543.21
# ended, # won → −$345.86 | −$51.48 | +$471.04 | −$42.42 | +$17.62
# is on its way to your wallet → 1.2
# of everything you have → 6.25 | 0.0321
# of it can leave now → $6,543.21
#h high → +$389.30 | −$211.60
#h low → −$13.60 | −$16.10
, since you got in → −$306.00 | −$272.00 | −$762.85 | −$307.50 | −$58.00
All of it → $5,261.40 | $0.00
All your places together → $14,108.23 | $13,351.17
At auto-sell from entry → −$293.58
At auto-sell from now · est. after fees → −$215.38
At or above → $11
At the target, # → −4.5% | −6.4%
At this price or better → 51,000
At worst → +$529 | −$11,376.28 | −$3,286.25
Auto-close → +1.9% | −0.1%
Auto-close price: # → 51,200 | 52,793
Auto-sell → −$272.00
BTC moved down at least # from the daily open on # of the last # compl → 2.00% 0 89 2.00% 0 89
Back to now → $13,557 | −$610.80
Best and worst → −$66.22 | −$280 | −$51.48 | +$137.80 | −$116 | −$42.42 | +$17.62
Bitcoin → 0.9×
Bitcoin rose # or more within a day on none of the last ~. → 1.9% | 3.5%
Bought → $469.13 | $299.42
Change by trade → −$506.26
Change from now → −$854.25
Changed what you have by → +$85.91 | −$63.93
Checking exits → −$590.75 | +$263.50 | +15.9% | −$48.30 | −9.9% | +$299.69 | −$539.90 | −$330.79 | −42.2% | +$331.50 | +39.4% | +$9.00 | +0.9%
Current exits → −$163.54 | +$125.58
Dollars → $13,062.84 | $777.67 | $12,406.17
Dollars in trading → $11,839.41
ETH sold → $62.51
Entry → $0.00
Equity over ~, low #, high #, change Unknown → $12,305.90 $12,370.90
Esc → −10% $13,558
Estimated P&L → −$136.00
Ethereum → 0.7×
Everything you’d have → −$569.50 | −$200.10 | +$489.90 | $14,405.73 | $13,538.73 | $13,963.13 | $14,100.93 | −$7.30 | $14,465.63 | +$357.40 | $13,572.73 | $14,091.30 | $12,643.17 | $11,776.17 | $12,200.57 | $12,338.37 | $12,726.20 | $13,599.23 | $14,161.43 | $14,526.13 | $11,810.17 | $12,328.74 | $13,648.67 | $12,815.67 | $13,206.07 | $13,341.54 | −$9.63 | $13,731.70 | $13,197.60 | −$439.36 | $12,861.09 | −$775.87 | $5,445.15 | −$67.00
Everything, before fees → −$611 | +$770 | −$362 | +$625 | −$1,166 | +$1,383 | −$1,280 | −$101
Fee inside it → $2.01 | $2.33
Free to use → $4,256.40 | $0.00
Free to use after → $7,011.11 | $4,256.40
If BTC falls #, your long costs about #. That the exchange closes a tr → 5% $427 | 5% $50 | 5% $77
If Bitcoin falls #, you lose # → 10% $854.25 | 6.5% $552.50 | 60% $5,125.50 | 10% $100.50 | 6.5% $65.00 | 60% $603.00
If Bitcoin falls #, you lose # on what could be read → 10% $854.25 | 6.5% $552.50 | 60% $5,125.50 | 10% $535.50 | 6.5% $535.50 | 60% $535.50
If ETH falls #, your ETH and your long cost about # together. That the → 10% $604 | 10% $686
If Ethereum falls #, you lose # → 7.3% $439.36
If Ethereum goes to zero, you lose # → $740.40 | $7,813.23
If Ethereum rises #, you make # → 100% $6,042.45
If Solana falls #, you lose # → 14% $775.87 | 20% $1,065.91
If Solana falls #, you make # → 14% $357.40 | 20% $506.98
If Solana falls #, you make # on what could be read → 14% $357.40 | 20% $506.98 | 14% $380.53 | 20% $586.61
If everything falls #, you lose # → 10% $610.80 | 25% $1,527.00 | 10% $1,165.85 | 25% $1,827.99 | 10% $1,280.23 | 25% $3,232.97 | 10% $100.50 | 25% $251.25
If everything falls #, you lose # on what could be read → 10% $610.80 | 25% $1,527.00 | 25% $1,400.12 | 10% $362.47 | 25% $244.72
If everything falls #, you’d lose about #. Of your trades, one would e → 10% $292 | 10% $278 | 10% $362
If everything falls #, you’d lose about #. That the exchange closes a  → 10% $611 | 10% $1,166
If everything goes to zero, you lose # → $2,819.46 | $2,169.77 | $11,323.00 | $1,005.00
If everything goes to zero, you lose # on what could be read → $2,819.46 | $1,983.84
If everything goes to zero, you make # on what could be read → $418.40 | $0.00
If the auto-close fires, # → +1.9% | −0.1%
In a day → −$25.39 | +$31.00
In a week → −$58.68 | −$2.90
It is → $14,108.23
It was → $10,685.13
Leverage → 40×
Liquidation → 61.5% | −$429.18 | −$272.00
Long → 45,225 | 0.03228
Margin + fee → $5,311.09 | $19.29
Mark → +$263.50 | −$48.30
Not known if it can → 86.5% | $11,801.00
Open → −$854.25
Open P&L → +$263.50
Open trades → −$291.06
Price change · # at # estimated # → −5% 47,738, −$163.54 | −5% 47,738, −$293.58
Price change · # at #, estimated # → −5% 143.74 +$125.58
Projected account value → $13,557 | −$610.80
Reading the newest. → $14,108
SOL → 151.20
SOL you own, to its auto-sell → −$109.38
SOL, # traded → $13,351 | $14,169 | $5,512 | $0
Sell if the mark price falls to → 12%
Sending from trading costs # and takes ~ → 1.2
Short → 0.06625
Solana → 1.1×
Solana fell # or more within a day on none of the last ~. → 14.1%
Solana rose # or more within a day on none of the last ~. → 5.8%
Stop → −$269.96
Target → −4.5% | +$1,156.00 | −6.4%
Target price: # → 48,000
To liquidation from there → 58.8%
Today → +$12.62 | −$1.45
Trades → −$506.26
Trading account → $5,261.40 | $0.00
Waiting for history → 50,250 | 3,127.4 | 151.30
What # could do → $900
What could be read → $14,108.23 | $14,108 | $13,351.17 | $13,351 | $945.00 | 6.25 | $100.39 | 0.0321 | −$28.75 | −2.95% | +$1.97 | +2.00%
What could be read: # → $14,108.23 | $13,351.17
What could be read: # in dollars → $12,406.17 | $13,062.84 | $13,123.34
What it changed in all you have → −$3.73 | −$0.22 | −$0.23
With this order → −$293.58
Year → $14,108.23 | $13,351.17
You earn when it falls → 50,250 | +2.53% | 151.30 | −3.07%
You have now → $14,108.23
You would have → $13,988.23
Your # SOL → −$132.50 | −$189.00
Your # SOL, from now → −$132.50
Your coins → +$126 | −$1,045.39 | −$261.35 | −$209.77 | −$94 | +$113 | −$94.50 | −$109.37 | −$117.74
Your long # → −$854.25 | −$552.50 | −$5,125.50 | 8× | +$5,942.06 | −$639.00 | −$432.06 | −$907.80 | −$100.50 | −$65.00 | −$603.00
Your long #, after your buy at # → −$7,712.84
Your trades → −$506 | +$644 | −$506.26 | −$1,774.07 | −$1,265.65 | −$1,048 | +$1,258 | −$1,048.11 | −$1,627.01 | −$1,162 | −$1,162.48 | −$10,780.24 | −$3,031.99 | −$101 | −$100.50 | −$1,005.00 | −$251.25
at the end → $14,108.23 | $10,742.14
best → +$138 | −$66.22
now → $14,108.23
of what you trade with → −$136.36
worst → −$280 | −$116
~, ~ UTC → $10,742.14
`;
const TWICE = `
column place trading: Kept by: Hyperliquid → $0.00
column worth: at the end → $0.00
desk a ticket and its stops: You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
desk account: Trading → $0.00
desk book SOL-PERP: Spread # → 40.00 | 120.00
desk book SOL-PERP: Total → 30.00 | 90.00
desk first: You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
desk history: ETH · Amount → −$1.10
desk positions: Leverage → 0.97× | 0.89× | 0.19×
desk positions: You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
desk sure cancel: Equity → $12,345.67
desk sure close at a price: Equity → $5,261.40
desk sure close, stop to entry: Review · Close # → 25%
desk sure ladder: Equity → $12,345.67 | $5,261.40
desk sure more margin: Equity → $12,345.67 | $11,801.00
desk sure no stop: Equity → $12,345.67
desk sure open without a stop: Equity → $12,345.67 | $5,261.40
desk sure protect: Equity → $12,345.67
glass activity: Dec → −$2.29
glass activity: no trade ended → −$2.29
glass coin ETH: Long → 1.5 | 3.5
glass deal BTC-PERP : # BTC → 0.17 | 0.02
glass exit SOL SOL-PERP stop 158: All of it → $12,345.67
glass exit SOL SOL-PERP stop 158: Free to use → $7,011.11
glass exit SOL SOL-USDC stop 140: All of it → $12,345.67
glass exit SOL SOL-USDC stop 140: Free to use → $7,011.11
glass exit SOL SOL-USDC target 170: All of it → $12,345.67
glass exit SOL SOL-USDC target 170: Free to use → $7,011.11
glass home: Dec → −$2.29
glass home: Everything you have → $0.00
glass home: In at # → 48,700 | 140.25 | 49,800
glass home: no trade ended → −$2.29 | −$42.42
glass if buy a coin: Everything you have → $0.00
glass if buy a coin: Long → 47,100 | 55,500
glass if close half: Everything you have → $0.00
glass if close half: Long → 47,100 | 55,500
glass if protect: Everything you have → $0.00
glass if protect: Long → 47,100 | 55,500
glass if protect: Short → $3,480
glass if sent: Dollars in your wallet → $717.17
glass if sent: Everything you have → $0.00
glass if sent: Long → 47,100 | 55,500
glass margin SOL SOL-PERP add 50: Free to use → $7,011.11
glass margin SOL SOL-PERP add 50: In this trade → $513.72
glass margin SOL SOL-PERP take 10: Free to use → $7,011.11
glass margin SOL SOL-PERP take 10: In this trade → $513.72
glass money: closed → $1.00
glass money: network fee → $1.00
glass own home: Everything you have → $0.00
glass own home: Long → 47,100 | 55,500
glass place trading: Year → $0.00
glass sure cancel: All of it → $12,345.67
glass sure ladder: All of it → $12,345.67
glass sure no stop: All of it → $12,345.67
glass sure no stop: Free to use → $7,011.11
glass sure open without a stop: All of it → $12,345.67
glass sure protect: All of it → $12,345.67
glass sure protect: Free to use → $7,011.11
glass trade BTC BTC-PERP short 900 5 51200 48000: at → 3% | 5%
glass trade ETH ETH-PERP long 500: at → 3% | 5%
glass trade SOL SOL-PERP short 40 153 157: at → 3% | 5%
glass worth: Year → $0.00
phone coin BTC: Best and worst → −$66.22
phone coin ETH: Best and worst → +$83.94 | +$17.62
phone coin ETH: Long → 1.5 | 3.5
phone coin SOL: Best and worst → −$51.48 | −$42.42
phone done buy a coin: Bought # SOL → 1.98
phone home: Best and worst → −$66.22 | +$83.94
phone margin SOL SOL-PERP add 50: Free to use → $7,011.11
phone margin SOL SOL-PERP take 10: Free to use → $7,011.11
phone own home: Long → 47,100 | 55,500
phone place trading: Kept by: Hyperliquid → $0.00
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo 100: # ETH → 0.0321
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo ETH 0.01: # ETH → 0.0321
phone sure cancel: Trading account → $12,345.67
phone sure ladder: Trading account → $12,345.67
phone sure no stop: Free to use → $7,011.11
phone sure no stop: Trading account → $12,345.67
phone sure open without a stop: Trading account → $12,345.67
phone sure protect: Free to use → $7,011.11
phone sure protect: Trading account → $12,345.67
phone worth: at the end → $0.00
`;
const UNREAD_SIGNS = `
glass stories of trades → 0 0 0 0 0 0 3 1 3 1 3 1 1 1 3 0 1 0 1 0 0 0 3 1 1 1 0 1 1 0 0 0 0 0
glass if close half → 15 15 6 10 11 5 2 0 5 1 4 0 2 1 3 6 5 5 6 10 8 7 9 2 2 4 8 5 5 6 7 7 6 6
glass if close, stop to entry → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass if close at a price → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass if close all → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 1 1 1 1 1 1 1 0 0 0 1 1 1 1 1 1 0 0
glass if flip → 1 1 1 1 1 1 0 0 0 0 0 0 1 0 0 1 1 1 1 1 1 1 0 0 0 1 1 1 1 1 1 1 1 1
glass if protect → 15 15 6 10 11 5 2 0 5 1 4 0 2 1 3 6 5 5 6 10 8 7 9 2 2 4 8 5 5 6 7 7 6 6
glass if no stop → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass if open → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 1 1 1 1 1 1 1 1 1
glass if open without a stop → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 1 1 1 1 1 1 1 1 1
glass if add → 1 1 1 1 1 1 0 0 0 0 0 0 1 0 0 1 1 1 1 1 1 1 0 0 0 1 1 1 1 1 1 1 1 1
glass if buy a coin → 15 15 6 10 11 5 2 0 7 2 5 2 3 1 3 6 5 4 6 9 7 7 9 3 2 4 7 4 5 6 6 6 5 6
glass if ladder → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 1 1 1 1 1 1 1 1 1
glass if more margin → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass if cancel → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 1 1 1 1 1 1 1 0 0 0 1 1 0 1 1 1 0 0
glass if change → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1 0 0 0 1 1 0 1 1 1 0 0
glass if -0.1 → 3 3 3 3 1 3 1 0 1 0 1 3 3 0 3 3 3 0 3 1 1 3 1 3 0 1 1 3 3 3 0 3 0 3
glass if 0.12 → 3 3 3 3 0 3 0 0 0 0 0 3 3 0 3 3 3 0 3 0 0 3 0 3 0 0 0 3 3 3 0 3 0 3
glass if sent → 15 15 6 10 8 6 2 0 6 1 5 0 5 1 3 6 5 6 6 10 8 8 7 2 2 2 8 5 6 7 8 8 7 7
glass if moved → 2 2 2 2 2 2 0 0 0 0 0 2 0 0 0 2 2 0 2 0 0 2 0 2 0 1 0 2 2 2 2 2 2 2
column room activity 0 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 1 1 0 1 1 1 1 0
column room done 3 → 2 2 3 4 4 3 4 3 4 3 4 3 3 3 4 3 3 3 3 4 4 3 3 3 3 3 4 3 3 3 3 3 3 3
glass sure close half → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure close half → 0 0 0 0 0 0 2 2 2 2 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure close, stop to entry → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
phone sure close, stop to entry → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0
desk sure close, stop to entry → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 2 2 2 0 0 0 0 0 0 0 0
glass sure close at a price → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 1 1 1 0 0 0 0 1 1 0 0 0 0 0 0
phone sure close at a price → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 2 2 2 0 0 0 0 2 2 0 0 0 0 0 0
desk sure close all → 0 0 0 0 0 0 2 2 2 2 2 2 2 2 2 2 0 0 0 0 0 0 2 2 2 2 0 0 0 0 0 0 0 0
glass sure flip → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure flip → 0 0 0 0 0 0 3 3 3 3 3 3 3 3 3 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure protect → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure protect → 0 0 0 0 0 0 3 2 3 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure no stop → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure no stop → 0 0 0 0 0 0 3 2 3 2 3 2 2 2 2 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure open → 1 1 0 0 0 0 1 0 1 0 1 1 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
phone sure open → 0 0 0 0 0 0 1 0 1 0 1 1 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
desk sure open → 0 0 0 0 0 0 4 3 4 3 4 4 3 3 4 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure open without a stop → 1 1 0 0 0 0 1 0 1 0 1 1 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
phone sure open without a stop → 0 0 0 0 0 0 1 0 1 0 1 1 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
desk sure open without a stop → 0 0 0 0 0 0 4 3 4 3 4 4 3 3 4 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure add → 1 1 0 0 0 0 1 0 1 0 1 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
phone sure add → 0 0 0 0 0 0 1 0 1 0 1 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
desk sure add → 0 0 0 0 0 0 4 3 4 3 4 3 3 3 4 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure buy a coin → 1 1 0 0 0 0 2 1 2 1 2 1 1 1 2 1 1 1 1 2 2 1 2 1 1 1 2 1 1 1 1 1 1 1
phone sure buy a coin → 0 0 0 0 0 0 2 1 2 1 2 1 1 1 2 1 1 1 1 2 2 1 2 1 1 1 2 1 1 1 1 1 1 1
desk sure buy a coin → 0 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 0 0 0 0 0 0 1 1 1 1 0 0 0 0 0 0 0 0
glass sure ladder → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure ladder → 0 0 0 0 0 0 3 3 3 3 3 3 3 3 3 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure more margin → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure more margin → 0 0 0 0 0 0 2 2 2 2 2 2 2 2 2 2 0 0 0 0 0 0 2 2 2 2 0 0 0 0 0 0 0 0
desk sure cancel → 0 0 0 0 0 0 2 2 2 2 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass sure change → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 1 0 0 1 1 0 0 0
phone sure change → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 2 2 2 2 1 1 0 2 0 0 2 2 0 0 0
glass done close half → 3 3 3 4 4 3 4 3 4 3 4 3 3 3 4 3 3 3 3 4 4 3 3 3 3 3 4 3 3 3 3 3 3 3
phone done close half → 2 2 3 4 4 3 4 3 4 3 4 3 3 3 4 3 3 3 3 4 4 3 3 3 3 3 4 3 3 3 3 3 3 3
glass done protect → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass done open → 3 3 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 3 2 2 2 2 2 2 2 2 2 2 2
phone done open → 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 3 2 2 2 2 2 2 2 2 2 2 2
glass done buy a coin → 3 3 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2
phone done buy a coin → 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2
glass done margin → 1 1 0 1 1 0 1 0 1 0 1 0 0 0 1 0 0 0 0 1 1 0 1 0 0 0 0 0 0 0 0 0 0 0
phone done margin → 0 0 0 1 1 0 1 0 1 0 1 0 0 0 1 0 0 0 0 1 1 0 1 0 0 0 0 0 0 0 0 0 0 0
desk day left → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0
desk after → 0 0 0 1 1 0 1 0 1 0 1 0 0 0 0 0 0 0 0 1 1 0 1 0 0 0 1 0 0 1 0 0 0 0
glass read → 1 1 1 1 2 1 4 1 4 1 4 1 1 1 4 1 1 1 1 4 1 1 2 0 0 1 2 1 2 1 1 1 1 1
phone close BTC → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 1 1 1 1 0 1 0 0
phone close SOL → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 0 1 0 1 0 1 0 0
phone sell ETH → 1 1 1 1 0 1 0 0 0 0 0 1 1 0 1 1 0 0 0 0 0 1 0 1 0 0 0 0 0 0 0 0 0 0
phone sell SOL → 1 1 1 1 0 1 0 0 0 0 1 2 1 0 2 2 1 1 1 1 1 2 1 2 0 0 1 1 1 1 1 1 1 1
desk last → 0 0 0 0 0 3 0 3 0 3 0 0 0 3 0 0 0 3 0 0 0 0 5 5 5 5 0 0 0 0 0 0 0 0
glass home → 18 18 17 30 32 24 21 14 21 14 15 19 15 17 17 7 6 6 7 14 13 7 24 19 48 50 11 5 5 5 6 7 6 6
phone home → 5 5 7 12 13 8 8 1 8 1 2 1 1 1 2 2 4 3 5 6 7 3 8 3 2 2 3 5 3 2 0 4 0 3
glass own home → 14 14 5 9 10 4 2 0 7 2 5 1 3 1 3 5 4 4 5 9 7 6 9 2 2 4 7 4 4 5 6 6 5 5
phone own home → 2 2 2 7 8 3 2 0 7 1 6 2 1 0 3 2 4 3 5 6 7 3 7 2 1 1 3 5 3 2 0 4 0 3
phone there BTC 52000 → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0
phone there BTC 46900 → 0 0 0 1 1 0 1 0 1 0 1 0 0 0 1 0 0 0 0 1 1 0 0 0 0 1 1 0 1 0 0 0 0 0
phone there SOL 160 → 0 0 0 1 1 0 1 0 1 0 1 0 0 0 1 0 0 0 0 1 1 0 0 0 0 0 1 0 0 0 0 0 0 0
phone there ETH 2900 → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 1 1 0 0 0 0 0 0 0
phone there SOL 130 → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 1 0 0 0 0 0 0 0
glass money → 7 7 6 6 9 9 5 3 5 3 3 6 8 3 3 6 9 8 9 2 3 7 2 2 2 6 2 8 13 13 3 8 10 9
glass activity → 2 2 2 2 2 2 4 7 4 7 4 7 4 7 4 2 4 2 4 2 2 8 8 8 40 8 2 2 4 34 2 2 2 0
glass markets → 3 3 1 3 3 0 5 0 5 0 5 4 4 0 5 1 0 2 1 5 5 1 3 2 0 0 0 1 1 1 0 1 1 1
phone money → 2 2 2 2 7 7 2 1 2 1 1 1 2 1 1 1 5 4 5 1 1 2 1 1 1 3 0 5 5 8 1 5 5 4
phone activity → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 1 1 0 1 1 1 1 0
phone markets → 2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass worth → 1 1 1 1 7 7 1 0 1 0 0 3 3 0 0 1 4 4 5 1 1 1 1 1 1 2 1 5 6 8 1 5 4 4
phone worth → 1 1 1 1 6 6 1 0 1 0 0 4 4 1 1 1 2 2 3 0 1 1 0 0 0 1 0 4 4 8 1 4 3 2
column worth → 1 1 1 1 6 6 2 0 2 1 0 4 4 1 1 1 2 2 3 0 1 1 0 0 0 1 0 4 4 8 1 4 3 2
glass taken → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
phone taken → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass trades → 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 1 0 0 1 0 0 0 1 1 1 1 1 0 1 0 0
phone trades → 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 1 0 0 1 0 0 0 1 1 1 1 1 0 1 0 0
column trades → 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 1 0 0 1 0 0 0 1 1 1 1 1 0 1 0 0
glass place trading → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 3 1 3 1 1 1 1 1 1 3 1 3 3 3 1 3 1 3
phone place trading → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 3 0 3 0 1 1 0 0 0 2 0 3 3 4 1 4 1 3
column place trading → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 3 0 3 0 1 1 0 0 0 2 0 3 3 4 1 4 1 3
glass place wallet → 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 1 0 2 0 0 0 1 0 0 0 0 0 0 2 2 0 0 2 0
phone place wallet → 1 1 1 1 1 1 0 0 0 0 0 1 0 0 0 1 0 3 0 0 1 1 0 0 0 0 0 1 3 4 1 1 4 0
column place wallet → 1 1 1 1 1 1 0 0 0 0 0 1 0 0 0 1 0 3 0 0 1 1 0 0 0 0 0 1 3 4 1 1 4 0
glass next → 1 1 1 1 1 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 1 0 0 1 1 1 0 1
phone next → 1 1 1 1 1 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 1 0 0 1 1 1 0 1
column next → 1 1 1 1 1 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 1 0 0 1 1 1 0 1
glass away → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
glass coin BTC → 1 1 1 3 3 0 3 0 3 0 3 0 0 0 3 1 0 0 1 3 3 1 0 1 0 0 4 1 1 1 0 1 1 1
phone coin BTC → 1 1 1 5 5 0 5 0 5 0 5 0 0 0 4 1 0 0 2 5 5 1 0 0 0 0 6 1 1 2 1 2 1 1
glass coin SOL → 1 1 1 3 7 4 5 0 5 0 5 4 4 0 5 1 0 2 1 5 5 1 3 2 0 0 0 1 1 1 0 1 1 1
phone coin SOL → 1 1 1 5 7 2 6 0 6 0 6 2 2 0 6 1 0 1 2 6 6 1 5 1 0 0 1 2 1 2 1 2 1 1
glass coin ETH → 1 1 1 1 2 2 2 0 2 0 0 2 2 0 0 1 2 1 2 0 0 1 3 0 0 1 0 1 1 1 0 1 1 1
phone coin ETH → 1 1 1 1 1 1 1 0 1 0 0 1 1 0 0 1 1 0 2 0 0 1 5 0 0 1 1 2 1 2 1 2 1 1
glass order o-lim → 1 1 1 1 1 1 0 1 0 1 0 0 0 1 0 1 0 1 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
phone order o-lim → 1 1 1 1 1 1 0 1 0 1 0 0 0 1 0 1 0 1 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
column order o-lim → 1 1 1 1 1 1 0 1 0 1 0 0 0 1 0 1 0 1 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
glass order p-2 → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
phone order p-2 → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
column order p-2 → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
glass order c-part → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
phone order c-part → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
column order c-part → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
glass order c-cut → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
phone order c-cut → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
column order c-cut → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 1 1 1 1 0 0 0 1 0 0 1 1 0 0 0
glass line f3 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
phone line f3 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
column line f3 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass move x → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 1 0 0 1 0 0 0 0 1 0 0 0 0
phone move x → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 1 0 0 1 0 0 0 0 1 0 0 0 0
column move x → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 1 0 0 1 0 0 0 0 1 0 0 0 0
glass swap SOL sell 2 → 2 2 2 2 1 2 0 0 0 0 0 2 1 0 1 2 1 1 1 1 1 2 0 2 0 0 1 1 1 1 1 1 1 1
phone swap SOL sell 2 → 1 1 2 2 1 2 0 0 0 0 1 2 1 0 2 2 1 1 1 1 1 2 1 2 0 0 1 1 1 1 1 1 1 1
glass swap SOL buy 100 → 1 1 1 1 1 1 1 0 1 0 0 2 1 0 1 2 1 1 1 1 1 2 0 2 0 0 1 1 1 1 1 1 1 1
phone swap SOL buy 100 → 0 0 1 1 1 1 1 0 1 0 0 1 0 0 0 1 1 1 1 1 1 1 0 1 0 1 1 1 1 1 1 1 1 1
glass trade ETH ETH-PERP long 500 → 1 1 1 1 2 2 1 0 1 0 0 0 0 0 0 1 1 0 1 2 1 1 0 0 0 1 1 0 0 0 1 0 0 0
phone trade ETH ETH-PERP long 500 → 0 0 1 1 1 1 1 0 1 0 1 1 0 0 1 1 1 0 1 1 1 1 0 0 0 1 1 1 1 1 1 1 1 1
glass exit SOL SOL-PERP stop 158 → 2 2 1 2 2 1 1 0 1 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 0 1 0 1 0 1 0 0
phone exit SOL SOL-PERP stop 158 → 1 1 1 2 2 1 1 0 1 0 1 0 0 0 1 1 1 1 1 2 2 1 1 0 0 0 0 1 0 1 0 1 0 0
glass exit BTC BTC-PERP target 56000 → 2 2 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 2 1 2 1 0 1 0 0
phone exit BTC BTC-PERP target 56000 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 1 1 1 1 0 1 0 0
glass margin SOL SOL-PERP add 50 → 2 2 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 0 1 0 1 0 1 0 0
phone margin SOL SOL-PERP add 50 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 0 1 0 1 0 1 0 0
glass alert BTC BTC-PERP 52000 → 2 2 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
phone alert BTC BTC-PERP 52000 → 1 1 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
glass share BTC-PERP → 2 2 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 1 1 1 1 0 0 0 0 1 1 0 1 0 1 0 0
phone share BTC-PERP → 1 1 1 1 1 0 1 0 1 0 1 0 0 0 0 1 0 0 1 1 1 1 0 0 0 0 1 1 0 1 0 1 0 0
glass deal BTC-PERP  → 2 2 2 2 2 2 1 0 1 0 1 0 0 0 1 2 0 2 0 2 2 2 0 0 0 4 2 0 0 2 2 2 2 0
phone deal BTC-PERP  → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 0 1 0 1 1 1 0 0 0 4 1 0 0 1 1 1 1 0
glass deal ETH-PERP ETH-PERP:f4 → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
phone deal ETH-PERP ETH-PERP:f4 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 1 1 0 1 1 1 1 0
glass trade BTC BTC-PERP short 900 5 51200 48000 → 2 2 1 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 2 0 1 0 1 0 0 0
phone trade BTC BTC-PERP short 900 5 51200 48000 → 1 1 1 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 1 0 0 0 1 0 0 0
glass trade SOL SOL-PERP short 40 153 157 → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 1 1 0 1 1 1 1 0 0 0 0 1 0 0 0 1 0 0 0
phone trade SOL SOL-PERP short 40 153 157 → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 1 0 1 1 1 1 0 0 0 0 1 0 0 0 1 0 0 0
glass swap ETH sell 0.01 → 2 2 2 2 1 2 0 0 0 0 0 1 1 0 1 1 0 0 0 0 0 1 0 1 0 0 0 0 0 0 0 0 0 0
phone swap ETH sell 0.01 → 1 1 2 2 1 2 0 0 0 0 0 1 1 0 1 1 0 0 0 0 0 1 0 1 0 0 0 0 0 0 0 0 0 0
glass swap SOL sell 3 160 → 2 2 2 2 1 2 1 0 1 0 0 2 1 0 1 2 1 1 1 1 1 2 0 2 0 0 1 1 1 1 1 1 1 1
phone swap SOL sell 3 160 → 1 1 2 2 1 2 1 0 1 0 1 2 1 0 2 2 1 1 1 1 1 2 1 2 0 0 1 1 1 1 1 1 1 1
glass exit BTC BTC-PERP stop 49500 → 2 2 1 2 2 1 1 0 1 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 2 1 2 1 0 1 0 0
phone exit BTC BTC-PERP stop 49500 → 1 1 1 2 2 1 1 0 1 0 1 0 0 0 0 1 1 1 1 2 2 1 0 0 0 0 2 1 2 1 0 1 0 0
glass exit SOL SOL-USDC stop 140 → 2 2 1 1 2 2 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
phone exit SOL SOL-USDC stop 140 → 1 1 1 1 2 2 0 0 0 0 2 1 0 0 0 1 0 1 0 2 2 1 0 1 0 0 0 0 0 0 0 0 0 0
glass exit SOL SOL-USDC target 170 → 2 2 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
phone exit SOL SOL-USDC target 170 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
glass margin SOL SOL-PERP take 10 → 2 2 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 0 1 0 1 0 1 0 0
phone margin SOL SOL-PERP take 10 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 0 0 0 0 0 1 0 1 0 1 0 0
glass line f1 → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
phone line f1 → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
column line f1 → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass line f7 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
phone line f7 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
column line f7 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass line f5 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
phone line f5 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
column line f5 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 0 1 1 0 0 0 0 1 1 1 1 1 1 1 1
glass send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo 100 → 1 1 2 2 1 2 0 1 0 1 0 4 2 0 0 1 4 2 3 0 0 1 0 1 0 1 0 1 6 3 0 1 2 4
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo 100 → 1 1 2 2 0 2 0 0 0 0 0 0 2 0 0 1 0 2 0 0 0 2 0 0 0 0 1 1 2 2 1 1 2 1
glass send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo ETH 0.01 → 1 1 2 2 1 2 1 1 1 1 0 4 2 0 0 1 4 2 3 0 0 1 0 1 0 1 0 1 6 3 0 1 2 4
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo ETH 0.01 → 1 1 2 2 0 2 2 0 2 0 0 0 2 0 0 1 0 2 0 0 0 2 0 0 0 0 1 1 2 2 1 1 2 1
glass shift wallet trading 100 → 1 1 1 1 0 1 2 1 2 1 0 4 2 0 0 1 4 2 3 0 0 1 0 1 0 1 0 1 6 3 0 1 2 4
phone shift wallet trading 100 → 2 2 2 2 0 2 2 0 2 0 0 0 2 0 0 2 0 2 0 0 0 2 0 0 0 0 1 1 2 2 1 1 2 1
glass deal SOL-PERP  → 2 2 2 2 2 2 1 0 1 0 1 0 0 0 1 2 0 2 0 2 2 2 1 0 0 0 2 0 0 2 2 2 2 0
phone deal SOL-PERP  → 1 1 1 1 1 1 1 0 1 0 1 0 0 0 1 1 0 1 0 1 1 1 1 0 0 0 1 0 0 1 1 1 1 0
glass deal BTC-PERP BTC-PERP:f6 → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
phone deal BTC-PERP BTC-PERP:f6 → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 1 0 1 1 1 0 0 0 0 1 1 0 1 1 1 1 0
phone account → 6 6 6 6 6 6 5 5 5 5 5 5 5 5 5 6 5 5 5 5 5 6 5 5 5 5 5 5 5 6 5 6 5 5
glass add → 1 1 1 1 1 1 0 0 0 0 0 4 2 0 0 1 4 2 3 0 0 1 0 1 0 1 0 1 6 3 0 1 2 4
phone add → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 1 2 0 0 0 0 0 1 0 2 1 1 1 0
glass people → 0 0 0 0 0 0 0 1 0 1 0 4 2 0 0 1 4 2 3 0 0 1 0 1 0 1 0 1 6 3 0 1 2 4
phone people → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1 1 0 0 0 1
column people → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1 1 0 0 0 1
glass shift trading wallet 100 → 1 1 1 1 1 1 0 0 0 0 0 4 2 0 0 1 4 2 3 0 0 1 0 1 0 1 0 1 6 3 0 1 2 4
phone shift trading wallet 100 → 2 2 2 2 2 2 0 0 0 0 0 2 0 0 0 2 2 0 2 0 0 2 0 2 0 1 0 2 2 2 0 2 0 2
desk book BTC-PERP → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk book SOL-PERP → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk book ETH-PERP → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk trades BTC-PERP → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk trades SOL-PERP → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk trades ETH-PERP → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk ticket BTC-PERP → 1 1 1 1 6 1 6 0 6 0 6 3 1 0 0 0 0 0 0 6 6 1 1 1 1 2 5 0 0 1 2 0 1 0
desk ticket SOL-PERP → 1 1 1 1 6 1 6 0 6 0 7 1 1 1 0 0 0 1 0 6 6 1 6 0 0 1 2 0 0 1 2 0 1 0
desk ticket ETH-PERP → 1 1 1 1 2 2 1 1 1 1 0 0 1 0 0 0 0 0 0 2 2 1 9 1 1 2 2 0 0 1 2 0 1 0
desk holding BTC-PERP → 0 0 0 2 2 0 1 0 1 0 1 0 0 0 0 0 0 0 0 1 2 0 0 0 0 0 1 0 0 0 0 0 0 0
desk holding SOL-PERP → 0 0 0 6 6 4 1 0 1 0 1 0 0 0 0 0 0 0 0 5 6 0 1 0 0 0 0 0 0 0 0 0 0 0
desk market BTC-PERP → 0 0 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
desk market ETH-PERP → 0 0 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 2 1 1 1 1 1 1 1 1
desk risks → 2 2 2 2 2 1 1 1 1 1 1 1 1 1 1 2 1 1 2 2 2 2 1 1 1 1 2 2 2 2 2 2 1 1
desk leaving → 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
desk first → 0 0 0 0 0 0 3 3 3 3 3 3 0 3 3 0 0 0 0 0 0 0 2 2 2 12 0 0 0 0 0 0 0 0
desk a ticket and its stops → 1 1 1 1 2 2 4 4 4 4 3 3 1 3 3 0 0 0 0 2 2 1 11 3 3 14 2 0 0 1 2 0 1 0
desk shared ETH-PERP → 1 1 1 0 2 2 0 0 0 0 0 0 0 0 1 1 0 2 1 2 2 1 0 0 0 0 2 1 0 1 0 1 0 0
desk shared BTC-PERP → 1 1 1 0 0 0 0 0 0 0 0 0 0 0 1 1 0 0 1 0 0 1 0 0 0 0 0 1 0 1 0 1 0 0
desk answer what did i pay in fees → 1 1 1 1 2 1 0 0 0 0 0 0 0 0 0 1 0 2 0 2 1 1 0 0 0 0 2 2 0 2 2 2 2 0
desk answer am i safe → 2 2 2 2 2 0 0 0 0 0 0 0 0 0 0 2 0 0 2 2 2 2 0 0 0 0 2 2 1 2 2 2 0 0
desk answer what happened while i was away → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
desk answer how much funding did i pay this week → 1 1 1 1 2 1 0 0 0 0 0 0 0 0 0 1 0 2 0 2 1 1 0 0 0 0 2 2 0 2 2 2 2 0
desk watchlist → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk account → 1 1 1 1 0 0 0 0 0 0 0 0 0 0 1 1 1 1 1 1 0 1 1 0 0 1 1 1 1 3 1 1 1 1
desk positions → 1 1 2 6 5 0 5 0 5 0 5 0 0 0 1 2 1 0 2 5 5 2 5 0 0 5 4 2 2 2 2 2 2 1
desk orders → 1 1 1 1 1 3 0 3 0 3 0 0 0 3 0 1 0 3 0 1 1 0 5 5 5 5 1 0 0 1 1 0 0 0
desk history → 1 1 1 1 1 1 0 0 0 0 1 1 1 1 1 1 3 3 3 3 1 1 3 1 1 2 3 3 2 3 3 3 3 2
desk funding → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 2 3 2 3 1 1 2 0 0 2 3 3 2 3 3 3 3 2
asked how much do i have → 0 0 0 0 3 5 1 0 1 0 0 2 2 0 2 0 0 3 0 0 0 0 0 2 0 0 0 0 0 0 0 0 2 0
asked how much sol do i have → 0 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2 0 0 2 0 2 0 0 0 2 2 2 0 2 2 2
asked how much eth do i own → 0 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2 0 0 2 0 2 0 0 0 2 2 2 0 2 2 2
asked how much money is in trading → 0 0 0 0 0 2 0 0 0 0 0 2 2 0 2 0 0 0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 0
asked what is in my wallet → 0 0 0 0 2 2 1 0 1 0 0 2 2 0 2 0 0 1 0 0 0 0 0 2 0 0 0 0 0 0 0 0 1 0
asked how much can i spend → 0 0 0 0 1 2 0 0 0 0 0 2 2 0 2 0 0 1 0 0 0 0 0 2 0 1 0 0 0 0 0 0 1 0
asked how much can i withdraw → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0
asked what did i pay in fees this month → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 2 2 2 2 1 1 2 1 1 2 2 2 2 1 2 2 2 2
asked what did i pay in fees → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 0 2 0 2 1 1 0 0 0 0 2 2 0 1 2 2 2 0
asked why am i down → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 2 2 2 2 1 1 2 1 1 2 2 2 2 1 2 2 2 2
asked why am i up today → 1 1 1 1 1 1 0 0 0 0 0 0 0 0 0 1 2 2 2 2 1 1 2 1 1 2 2 2 2 1 2 2 2 2
asked my last trade → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked my best trade → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked my worst trade → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked my win rate → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked which coin cost me most → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked my leverage → 2 2 2 1 0 0 0 0 0 0 0 0 0 0 0 2 1 0 2 0 0 2 0 0 0 1 0 2 1 2 0 2 0 0
asked open trades → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 0 2 0 2 0 2 0 0
asked open orders → 2 2 2 2 2 0 2 0 2 0 2 0 0 0 0 2 0 0 0 2 2 2 2 0 0 0 2 0 0 2 2 0 0 0
asked my alerts → 2 2 2 2 2 2 0 0 0 0 0 0 0 2 0 2 0 0 0 0 0 2 0 0 0 0 0 0 0 2 0 2 0 0
asked my pnl → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 0 2 0 2 0 2 0 0
asked which trade is losing → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 0 2 0 2 0 2 0 0
asked when is the next funding → 2 2 2 1 1 1 1 1 1 1 1 1 1 1 2 2 1 1 2 1 1 2 1 1 1 1 1 2 1 2 0 2 0 0
asked am i safe → 2 2 2 2 2 0 0 0 0 0 0 0 0 0 0 2 0 0 2 2 2 2 0 0 0 0 2 2 1 2 2 2 0 0
asked can i walk away → 2 2 2 2 2 1 1 1 1 1 1 1 1 1 1 2 1 1 2 2 2 2 1 1 1 1 2 2 1 2 2 2 1 1
asked what can i lose → 2 2 2 5 4 2 4 1 4 1 4 2 2 1 5 2 1 1 2 4 4 2 4 2 1 1 2 2 1 2 0 2 2 2
asked how much is at risk → 2 2 2 5 4 2 4 1 4 1 4 2 2 1 5 2 1 1 2 4 4 2 4 2 1 1 2 2 1 2 0 2 2 2
asked when do i get liquidated → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 1 1 2 1 2 0 2 0 0
asked where is my btc liquidated → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 1 2 1 2 0 2 0 0
asked my entry in sol → 0 0 2 2 2 2 1 1 1 1 0 2 2 1 2 2 2 2 2 1 1 2 0 2 1 0 1 2 2 2 1 2 2 2
asked who did i send money to → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 2 2 0 0 2 0 0 0 0 2 0 0 0 0
asked how much did i withdraw → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0
asked what if btc falls 10% → 0 0 2 2 3 2 3 0 3 0 1 2 2 0 2 2 1 2 2 1 1 2 0 2 0 0 1 2 1 2 0 2 1 1
asked what if sol rises 20% → 0 0 2 2 4 2 4 0 4 0 1 2 2 0 2 2 1 3 2 1 1 2 0 2 0 0 0 2 1 2 0 2 1 1
asked what if everything falls 10% → 2 2 2 2 3 2 3 0 3 0 1 2 2 0 2 2 1 2 2 1 1 2 1 2 0 1 1 2 1 2 0 2 2 1
asked what if everything goes to zero → 2 2 2 2 3 2 3 0 3 0 1 2 2 0 2 2 1 2 2 1 1 2 1 2 0 1 1 2 1 2 0 2 2 1
asked what if btc hits 47000 → 0 0 2 2 3 2 3 0 3 0 1 2 2 0 2 2 1 2 2 1 1 2 0 2 0 0 1 2 1 2 0 2 1 1
asked what if eth doubles → 0 0 2 2 3 2 3 0 3 0 0 2 2 0 2 2 1 1 2 0 0 2 0 2 0 0 0 2 1 2 0 2 1 1
asked will sol rise → 0 0 0 0 1 1 1 0 1 0 0 1 1 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
asked why is sol down → 0 0 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2
asked what are the fees → 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1
asked which trades have no stop → 0 0 0 3 3 0 3 0 3 0 3 0 0 0 0 0 0 0 0 3 3 0 3 0 0 0 2 0 0 0 0 0 0 0
asked how is my btc doing → 0 0 2 2 2 2 0 0 0 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked my orders in eth → 2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
asked how much btc do i own → 0 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2 0 0 2 0 2 0 0 0 2 2 2 0 2 2 2
asked how much doge do i have → 0 0 0 0 3 5 1 0 1 0 0 2 2 0 2 0 0 3 0 0 0 0 0 2 0 0 0 0 0 0 0 0 2 0
asked where is my eth liquidated → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 2 2 0 0 2 0 0 2 0 0 0 1 0 2 0 2 0 2 0 0
asked how much funding does my btc cost a day → 2 2 2 1 1 1 1 1 1 1 1 1 1 1 2 2 1 1 2 1 1 2 1 1 1 1 1 2 1 2 0 2 0 0
asked fees on btc → 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 1
asked what did i make on eth this week → 0 0 2 2 2 2 0 0 0 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 0
asked what did i make on sol → 0 0 2 2 2 2 1 0 1 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked what did i make on btc this month → 0 0 2 2 2 2 0 0 0 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 0
asked my best trade this month → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked my worst trade last month → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked what did my btc cost me so far → 0 0 2 2 2 2 0 0 0 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked how much can my btc lose → 0 0 2 2 2 2 0 0 0 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked how much can my sol lose → 0 0 2 2 2 2 1 0 1 0 0 2 2 0 2 2 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked how much can my eth lose → 0 0 2 2 2 2 1 0 1 0 0 2 2 0 2 2 1 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked which trades lose money → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 0 2 0 2 0 2 0 0
asked which trades win → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 0 2 0 2 0 2 0 0
asked when did i buy sol → 0 0 2 2 2 2 1 1 1 1 0 2 2 1 2 2 2 2 2 1 1 2 0 2 1 0 1 2 2 2 1 2 2 2
asked what if btc rises 5% → 0 0 2 2 2 2 2 0 2 0 0 2 2 0 2 2 1 2 2 0 0 2 0 2 0 0 0 2 1 2 0 2 1 1
asked what if sol hits 130 → 0 0 2 2 4 2 3 0 3 0 1 2 2 0 2 2 1 3 2 1 1 2 1 2 0 0 0 2 1 2 0 2 1 1
asked what if eth hits 2900 → 0 0 2 2 3 2 3 0 3 0 0 2 2 0 2 2 1 1 2 0 0 2 1 2 0 1 0 2 1 2 0 2 1 1
asked what if eth goes to zero → 0 0 2 2 3 2 3 0 3 0 0 2 2 0 2 2 1 1 2 0 0 2 1 2 0 1 0 2 1 2 0 2 1 1
asked what if sol falls 20% → 0 0 2 2 4 2 3 0 3 0 1 2 2 0 2 2 1 3 2 1 1 2 1 2 0 0 0 2 1 2 0 2 1 1
asked my biggest trade → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked how many trades did i win → 2 2 2 2 2 2 0 0 0 0 0 0 0 0 0 2 0 2 0 2 2 2 0 0 0 0 2 2 0 2 2 2 2 0
asked how much is in my wallet → 0 0 0 0 2 2 1 0 1 0 0 2 2 0 2 0 0 1 0 0 0 0 0 2 0 0 0 0 0 0 0 0 1 0
asked how much margin do i use → 0 0 0 0 1 2 0 0 0 0 0 2 2 0 2 0 0 1 0 0 0 0 0 2 0 1 0 0 0 0 0 0 1 0
asked my total → 0 0 0 0 3 5 1 0 1 0 0 2 2 0 2 0 0 3 0 0 0 0 0 2 0 0 0 0 0 0 0 0 2 0
asked how much did i have a week ago → 0 0 0 0 3 5 1 0 1 0 0 2 2 0 2 0 0 3 0 0 0 0 0 2 0 0 0 0 0 0 0 0 2 0
asked how much did i have yesterday → 0 0 0 0 3 5 1 0 1 0 0 2 2 0 2 0 0 3 0 0 0 0 0 2 0 0 0 0 0 0 0 0 2 0
asked how much usdc do i have → 0 0 0 0 2 2 2 0 2 0 0 2 2 0 2 0 0 2 0 0 0 0 0 2 0 0 0 0 0 0 0 0 2 0
asked how much usdc is in my wallet → 0 0 0 0 2 2 1 0 1 0 0 2 2 0 2 0 0 1 0 0 0 0 0 2 0 0 0 0 0 0 0 0 1 0
asked how much funding do i pay a day → 2 2 2 1 1 1 1 1 1 1 1 1 1 1 2 2 1 1 2 1 1 2 1 1 1 1 1 2 1 2 0 2 0 0
asked what did i make on eth → 0 0 2 2 2 2 1 0 1 0 0 2 2 0 2 2 1 2 2 2 2 2 0 2 0 0 2 2 0 2 2 2 2 2
asked how much eth did i buy → 0 0 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 1 2 1 1 1 2 2 2 1 2 2 2
asked what if everything falls 25% → 2 2 2 2 3 2 3 0 3 0 1 2 2 0 2 2 1 2 2 1 1 2 1 2 0 1 1 2 1 2 0 2 2 1
asked what if btc falls 60% → 0 0 2 2 3 2 3 0 3 0 1 2 2 0 2 2 1 2 2 1 1 2 0 2 0 0 1 2 1 2 0 2 1 1
asked my trades → 2 2 2 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 2 0 0 2 0 0 0 0 0 2 0 2 0 2 0 0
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
  LATER_ON = new Map([...NOW, ...listed(TRUE_LATER)]),
  CALM = new Map([...NOW, ...listed(TRUE_CALM)]),
  EMPTY_ONE = new Map([...NOW, ...listed(TRUE_EMPTY)]),
  PART = listed(TRUE_PART),
  /** Where one figure rightly stands twice under the same words, as before and after a change that leaves it alone. */
  SAME = listed(TWICE);
/** How many lines of a screen, or of an answer, say that something isn't read, in each state of `FILLS`, `LOSES` and `LATER`, in its order. */
const signsIn = ({ lines }: { readonly lines: readonly string[] }): number => lines.filter((it) => UNREAD.test(it)).length;
const SIGNS = listed(UNREAD_SIGNS);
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
      const twice = before.has(figures) && !SAME.get(`${view.split(' › ')[0]}: ${words}`)?.has(figures);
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
  /\b(un)?read(ing)?\b|unknown|(not|isn’t|aren’t) known|couldn|loading|check(ing|ed)|unconfirmed|a moment|can’t be (ruled|read|shown)|fresh|not counted/i;
/** True whether or not anything was read. */
const ANYWAY =
  /^Not (moved|sent|credited): |^The time, or a move of every price|^Only dollars can be sent from here\. |^(I can’t answer that yet|Nothing is sent yet\.|Only your own money|Open your wallet first: it signs\..*|The account changed\. Nothing was sent\.|Nobody can tell you that|We give no advice .*|(Bitcoin|Solana) (rose|fell) # or more within a day on none of the last ~\.|It waits until the price is there\. Nothing is traded before that\.|We watch until .* Then we ask you: nothing is sent without your yes\.|(If the auto-(sell|close) only fills at|.*# if it only fills at) #|The exchange doesn’t say how much may leave, .*|Waiting for the day’s price range\. You can set a stop yourself\.|Digital money that no company .*|There will never be more than # million of them\.|If everything goes to zero, you lose #|SOL has no auto-close at the exchange\. .*)$/;
/** A heading beside its figure, or the choice of a form. */
const HEADING = /^(Can leave now|Spending, can leave now|# can leave your trading account)$/;
/** Real faults of the app that these laws found. Whoever repairs one takes its line out. */
const KNOWN: readonly (readonly [view: RegExp, line: RegExp, unless?: RegExp])[] = [
  // #19364
  [/ trades$/, /^no (auto-sell|target)$/],
  [/ share BTC-PERP$/, /^none$/],
  [/^phone exit BTC/, /^Set a target$/],
  // #19366
  [/ worth$/, /^(Every trade has its auto-(close|sell)|No trade is open)\.$/],
  // #19506
  [/ exit SOL SOL-USDC /, /^You have no SOL in trading any more\.$/],
  [/^column room activity /, /^Nothing has happened yet\./],
  [/^phone activity$/, /^Nothing yet$/],
  [/^desk waits$/, /^No$/],
  // #19540, and true: it has none.
  [
    / sure close at a price$/,
    /^Close all of your BTC long, .* your auto-sell stays as it is\.|^(None|all of it can go|none, all of it can go)$/,
    /orders/,
  ],
  // True of the bookings, which are read; and of the coins in their wallet, the only ones it can see.
  [/^asked /, /^(Nothing was booked|No trade of yours closed) /, /trades|funding/],
  [/^desk (first|positions|a ticket and its stops)$/, /^No open positions$/, /positions/],
  [/^asked /, /^Your coins have no auto-sell, worth$/],
  // The review of an order whose side isn’t read yet names no side.
  [/ sure protect$/, /^(Stop, not set yet|(\. )?If the auto-exit only fills at #:?)$/],
  // The page of a coin that stands open on their home, as it does for everybody after a press.
  [/^glass home$/, /^(The coin of Ethereum|Every use of the network|(No auto-close|No target|Set a target|none yet|all of it can go)$)/],
  // The heading over what they have.
  [/^glass sure /, /^All of it$/],
  // A review opens from what is read, so nobody meets it before their account is.
  [/ sure /, /^Connect the wallet you trade with first\.$/],
  // True of the trade it opens, whose side isn’t read yet.
  [/^desk sure flip$/, /^No auto-exit$/],
  // True: their SOL has none, and the review that would give it one waits for its price.
  [/^glass if protect$/, /^No (auto-close|target)$/],
  // The title of an example, which is about no account.
  [/^desk price ranges/, /^No open orders$/],
  // True: ETH has none.
  [/^glass read$/, /^Your (ETH|BTC) long has no auto-sell\.$/, /orders/],
  // #19366: ETH has none, SOL has one for a part.
  [/ worth$/, /^Don’t leave it alone yet: ETH and SOL have no auto-sell\.$/],
  [/^asked am i safe$/, /^SOL: # of # has no auto-sell: /],
  // True: it has none, and they were told so before the orders stopped answering.
  [/^phone home$/, /^Don’t leave it alone yet: SOL has no auto-close\.$/],
  // The answer in the column that says whether an order can only close.
  [/^desk orders$/, /^No$/],
  // The form of a trade that turns into one that makes theirs smaller, once theirs is read.
  [/ trade BTC .* short /, /^None$/],
];
/** What a screen says of nothing, or of all being well, only while something isn't read. */
function early({ seen, whole, missing }: (typeof partly)[number]): string[] {
  const wrong = new Set<string>();
  const count = (lines: readonly string[]) => {
    const all = new Map<string, number>();
    for (const line of lines.map(masked)) all.set(line, (all.get(line) ?? 0) + 1);
    return all;
  };
  for (const [view, { lines }] of seen) {
    const usual = whole().map((it) => count(it.get(view)!.lines));
    for (const [line, often] of count(lines))
      if (
        usual.every((it) => often > (it.get(line) ?? 0)) &&
        TELLS.test(line) &&
        ![UNREAD, ANYWAY, HEADING].some((it) => it.test(line)) &&
        !KNOWN.some(([where, what, unless]) => where.test(view) && what.test(line) && !unless?.test(missing))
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
type Missing = Readonly<Record<string, 'read' | 'loading' | 'failed'>>;
const FILLS: readonly Missing[] = [
  { '*': 'loading' },
  { '*': 'failed' },
  { '*': 'loading', ...FIRST },
  { '*': 'loading', ...TRADES },
  { '*': 'failed', ...TRADES, account: 'read' },
  { '*': 'loading', ...TRADES, account: 'read', orders: 'read', worth: 'read' },
];
const LOSES: readonly Missing[] = [
  { orders: 'failed', 'coin stops': 'failed', worth: 'failed' },
  { account: 'failed', moves: 'failed', rules: 'failed' },
  { prices: 'loading', coins: 'loading', vaults: 'loading' },
  { trades: 'failed', funding: 'failed', wallet: 'failed', alerts: 'failed' },
  { positions: 'loading', days: 'loading', past: 'loading' },
];
/** What isn't there the first time that somebody opens the page: what was read once stays, with its time, so only a new person sees this. */
const NEW: readonly Missing[] = [
  { wallet: 'failed', alerts: 'failed' },
  { account: 'failed', vaults: 'failed' },
  { coins: 'failed', trades: 'failed' },
  { positions: 'failed', worth: 'failed', rules: 'failed' },
  { orders: 'failed', 'coin stops': 'failed', funding: 'failed' },
  { orders: 'loading', 'coin stops': 'loading', trades: 'loading', worth: 'loading' },
];
/** Somebody comes back, and the newest isn't there yet, or can't be read. */
const BACK: readonly Missing[] = [
  { '*': 'loading', ...FIRST },
  { '*': 'failed', ...FIRST },
];
/** The same while the page shows a price 10% lower, or another day. */
const MOMENTS: readonly Missing[] = [
  { coins: 'failed', orders: 'failed' },
  { wallet: 'failed', trades: 'failed' },
];
const LATER: readonly Missing[] = [
  { orders: 'failed' },
  { account: 'loading', wallet: 'failed' },
  { trades: 'loading', worth: 'loading', funding: 'failed' },
];
/** The same of somebody with one trade and dollars, and of somebody who has nothing yet: there every early "none" would be believed. */
const CALM_NEW: readonly Missing[] = [
  { orders: 'failed', trades: 'failed' },
  { positions: 'failed', moves: 'failed' },
  { account: 'failed', coins: 'failed' },
];
const EMPTY_NEW: readonly Missing[] = [
  { orders: 'failed', trades: 'failed' },
  { positions: 'failed', moves: 'failed', alerts: 'failed' },
  { coins: 'failed', funding: 'failed' },
  { account: 'failed', vaults: 'failed' },
];
type When = 'now' | 'if' | 'then' | 'later' | 'calm' | 'empty';
/** Each of those states: what the screens told in it, and what the same screens tell once all is read. */
const partly: { readonly missing: string; readonly seen: Seen; readonly whole: () => readonly Seen[]; readonly when: When }[] = [];
let now: Seen, fallen: Seen, risen: Seen, before: Seen, opened: Seen, later: Seen, calmly: Seen, empty: Seen;
const behind: Map<string, ReturnType<typeof readFrom>> = new Map();
/** What sends, signs, copies or leaves. */
const NEVER = /^ *(Review|Send|Sign|Copy|Confirm|Delete|Remove|Close|Half|Cancel|Withdraw|Try again|Back|Take the line away)\b/i;
const SPAN = /^ *(~|\d+ min|# ?[dhmw]|(Day|Week|Month|Year)( ?#[A-Z])?|# months?)$/i;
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
  // Room for every column a list has.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1500 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 900 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private on = true;
      constructor(private readonly told: (all: object[]) => void) {}
      observe = (target: Element) =>
        void setTimeout(() => this.on && this.told([{ target, contentRect: { width: target.clientWidth, height: target.clientHeight } }]));
      unobserve = nothing;
      disconnect = () => void (this.on = false);
    },
  );
  // Four pictures a second are enough for whoever only reads.
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 250));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal('isSecureContext', false);
  // Nothing here has a style, and the switch says what the beta's own page does: both are looked for on every draw, in one page of 200 screens.
  const unstyled = new Proxy({}, { get: (_, key) => (key === 'getPropertyValue' ? () => '' : '') }) as CSSStyleDeclaration;
  vi.stubGlobal('getComputedStyle', () => unstyled);
  localStorage.setItem('intafaced:switch:one-line', '1');
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
  w.lose(FILLS[0]!);
  const { openPlug } = await import('./live');
  window.history.replaceState(null, '', `#take=${THEIRS[0]![0]}`);
  const { plug } = openPlug();
  const { views, times } = await screens(plug);
  // A window of the desk looks for the order box through the whole page: here it finds one at once.
  document.body.innerHTML = '<div class="boxes"><i class="ticket"></i></div>';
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
  /** As a new price would: a form asks for the market first, and draws what came of it with the next price. */
  const again = async (all: readonly View[]): Promise<void> => {
    await act(async () => all.forEach((one) => roots[views.indexOf(one)]!.render(one[1]())));
    await quiet();
  };
  const { asked } = await import('./ui/glass/asked');
  const { toldOf } = await import('./ui/glass/stage-told');
  const look = (): Seen => {
    const seen = new Map([...boxes].map(([name, box]) => [name, readFrom(box)]));
    for (const question of QUESTIONS) {
      const told = asked(plug, question, false) ?? toldOf(plug, question),
        box = document.createElement('div');
      for (const text of told ? [told.title, ...told.lines.flatMap((it) => [it.words, it.text]), told.topic?.text, told.foot] : [])
        if (text) box.appendChild(document.createElement('p')).textContent = String(text);
      seen.set(`asked ${question}`, readFrom(box));
    }
    return seen;
  };
  const missing = async (all: readonly Missing[], whole: () => readonly Seen[], when: When = 'now'): Promise<void> => {
    for (const one of all) {
      await act(async () => w.lose(one));
      await quiet();
      partly.push({ missing: `${when} ${JSON.stringify(one)}`, seen: look(), whole, when });
    }
  };
  const read = async (): Promise<Seen> => {
    await act(async () => w.lose({}));
    await quiet(8000);
    await again(views);
    await quiet(6000);
    for (let i = 0; i < 3; i++)
      await again(views.filter(([name]) => boxes.get(name)!.textContent!.match(/Reading (the market|what this trade holds)/)));
    return look();
  };
  await missing(FILLS, () => [now]);
  now = await read();
  const goTo = async (moment: Moment): Promise<Seen> => {
    await act(async () => times.line.put(moment, true));
    await quiet(1500);
    return look();
  };
  fallen = await goTo({ is: 'if', move: -0.1, typed: true });
  await missing(MOMENTS, () => [now, fallen], 'if');
  await act(async () => w.lose({}));
  risen = await goTo({ is: 'if', move: 0.14, typed: true });
  before = await goTo({ is: 'then', t: Date.now() - 2 * DAY * MINUTE });
  await missing(MOMENTS, () => [now, before], 'then');
  await act(async () => w.lose({}));
  await act(async () => times.line.put({ is: 'now' }, true));
  await quiet(1500);
  // What lies behind a tab, a fold or a choice of a form. Nothing is sent by it: that takes a review, and no service answers here.
  const idle = new Set<string>(),
    pressed = new Set<string>();
  for (let round = 0; round < 26; round++) {
    const turn: { name: string; box: Element; said: string; id: string; was: string; one: HTMLElement }[] = [];
    for (const [name, box] of boxes) {
      // A form has the most to choose from.
      if (round > 9 && !/ ticket /.test(name)) continue;
      const product = name.split(' ')[0]!;
      for (const one of box.querySelectorAll<HTMLButtonElement>('button,[role=tab],summary')) {
        const said = masked(`${one.getAttribute('aria-label') ?? ''} ${one.textContent}`),
          id = product + said;
        if (one.disabled || pressed.has(name + said) || idle.has(id) || NEVER.test(said)) continue;
        pressed.add(name + said);
        // The spans of a chart are the same on every page.
        if (SPAN.test(said)) idle.add(id);
        turn.push({ name, box, said, id, was: box.textContent!, one });
        break;
      }
    }
    if (!turn.length) break;
    await act(async () => turn.forEach(({ one }) => one.click()));
    for (const { name, box, said, id, was } of turn)
      // What does nothing here does nothing on the next page either.
      if (box.textContent === was) idle.add(id);
      else behind.set(`${name} › ${said}`, readFrom(box));
  }
  // What a form says of an amount, as it is typed.
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  for (const amount of ['60', '1.2']) {
    await act(async () => {
      for (const box of boxes.values()) {
        const one = [...box.querySelectorAll('input')].find(
          (it) =>
            !it.disabled &&
            (it.value === '' || it.value === '60') &&
            /^(text|number|)$/.test(it.type) &&
            !/address|name|search/i.test(it.outerHTML),
        );
        if (!one) continue;
        set.call(one, amount);
        one.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await quiet();
    for (const [name, box] of boxes) if (box.querySelector('input')) behind.set(`${name} › typed ${amount}`, readFrom(box));
  }
  opened = look();
  await missing(LOSES, () => [now, opened]);
  let people = 10;
  /** The app begins anew for whoever signs in. */
  const enter = async (user: string, wallet: string): Promise<void> => {
    const shells = views.filter(([name]) => /^(glass|phone) home$/.test(name));
    await act(async () => shells.forEach((one) => roots[views.indexOf(one)]!.render(null)));
    window.history.replaceState(null, '', '/');
    await act(async () => w.enter(user, wallet));
    await again(shells);
  };
  /** Somebody new signs in, with the account as it is now. */
  const comes = async (all: readonly Missing[], whole: () => readonly Seen[], when: When = 'now'): Promise<void> => {
    for (const one of all) {
      w.lose(one);
      people += 1;
      await enter(`new${people}`, `0x${String(people).repeat(20)}`);
      await quiet(1500);
      partly.push({ missing: `new ${when} ${JSON.stringify(one)}`, seen: look(), whole, when });
    }
  };
  const kept = Object.entries(localStorage);
  /** Somebody comes back: their own page remembers what they saw, so it stands at once and is told as what it was. */
  const back = async (kept: [string, unknown][], one: Missing, whole: () => readonly Seen[], when: When): Promise<void> => {
    await enter('bo', `0x${'b0'.repeat(20)}`);
    w.lose(one);
    for (const [name, value] of kept) localStorage.setItem(name, String(value));
    await enter('ann', ME);
    partly.push({ missing: `back ${when} ${JSON.stringify(one)}`, seen: look(), whole, when });
  };
  await comes(NEW, () => [now, opened]);
  await back(kept, BACK[0]!, () => [now, opened], 'now');
  w.lose({});
  await act(async () => badHour());
  later = await read();
  await missing(LATER, () => [later], 'later');
  await act(async () => withGaps());
  await missing([{}], () => [later], 'later');
  await act(async () => calm());
  await comes(CALM_NEW, () => [calmly], 'calm');
  w.lose({});
  await enter('ann', ME);
  calmly = await read();
  window.dispatchEvent(new Event('pagehide'));
  await back(Object.entries(localStorage), BACK[1]!, () => [calmly], 'calm');
  await act(async () => nothingYet());
  await comes(EMPTY_NEW, () => [empty], 'empty');
  empty = await read();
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
  expect(
    [...now].filter(([, { lines }]) => lines.some((it) => /^Reading (the market|what this trade holds)/.test(it))).map(([view]) => view),
  ).toEqual([]);
  expect(untrue(now, NOW)).toEqual([]);
  expect(untrue(behind, NOW)).toEqual([]);
  expect(untrue(opened, NOW)).toEqual([]);
  expect(untrue(later, LATER_ON)).toEqual([]);
  expect(untrue(calmly, CALM)).toEqual([]);
  expect(untrue(empty, EMPTY_ONE)).toEqual([]);
  expect(untrue(fallen, IF)).toEqual([]);
  expect(untrue(risen, IF)).toEqual([]);
  expect(untrue(before, THEN)).toEqual([]);
});

// Catches: a part told as the whole, or an old or empty value told as an amount, while a page fills or after a part of it stopped answering; the schemas hold
// what a service answers, never what a screen makes of no answer.
it('tells no other figure while something isn’t read', () => {
  const truth = { now: NOW, if: IF, then: THEN, later: LATER_ON, calm: CALM, empty: EMPTY_ONE };
  expect(partly.flatMap((one) => untrue(one.seen, truth[one.when], PART).map((it) => `${one.missing}: ${it}`))).toEqual([]);
});

// Catches: "none", "no orders", "$0", "set one" or "every trade has its auto-close" on a screen that hasn't read it, or couldn't; #19364 and #19366 stood in the
// app when this was written, with every other test green.
it('never says that there is nothing, or that all is well, because something isn’t read', () => {
  expect(partly.flatMap((one) => early(one).map((it) => `${one.missing}: ${it}`))).toEqual([]);
});

// Catches: a screen that stops saying that a part is missing, so that what is left reads as the whole; it still draws, and every type still fits.
it('goes on saying what isn’t read, wherever it says so', () => {
  const silent: string[] = [];
  partly.forEach(({ missing, seen }, i) => {
    for (const [view, often] of SIGNS) {
      const least = Number([...often][0]!.split(' ')[i]),
        one = seen.get(view);
      if (one && signsIn(one) < least) silent.push(`${view}: ${signsIn(one)} of ${least} lines say so while ${missing}`);
    }
  });
  expect(silent).toEqual([]);
});
