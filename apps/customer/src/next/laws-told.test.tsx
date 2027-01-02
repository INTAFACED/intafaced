// @vitest-environment happy-dom
/**
 * What every screen tells, held against the account it tells it of: no figure that the account doesn't explain, and nothing said before it was read.
 * Four persons are given as our services answer for them: one who trades, the same one after a bad hour, a calm one, and one who has nothing yet. The
 * whole real engine reads them, and every page of the desk, the glass and the phone draws them, also while a part isn't read. Every figure is made up: TEST.
 */
import { Fragment, useState, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Dec, Draft, MarketId, Outcome, Plug } from './plug';
import type { Moment } from './ui/sheet/moment';
import { scopeOf } from './ui/sent/sent';
import { NOT_YET } from './base/known';
import { useLive } from './base/use-live';

const w = vi.hoisted(() => {
  // The build of React that people get: it draws the same twice as fast.
  process.env.NODE_ENV = 'production';
  /** React draws in real turns of the machine, which the made-up clock knows nothing of. Counted here, so that the clock can wait for them. */
  const turns = new Set<unknown>(),
    { setImmediate: turn, clearImmediate: noTurn } = globalThis;
  vi.stubGlobal('setImmediate', (then: (...of: unknown[]) => void, ...of: unknown[]) => {
    const id = turn(() => {
      turns.delete(id);
      then(...of);
    });
    turns.add(id);
    return id;
  });
  vi.stubGlobal('clearImmediate', (id: NodeJS.Immediate) => {
    turns.delete(id);
    noTurn(id);
  });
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
  type State = 'read' | 'loading' | 'failed' | 'old';
  const stores = new Map<string, { of: string; told: Set<() => void>; now: unknown; at: number }>();
  const answers: { of: string; key: RegExp; value: unknown; bare?: true }[] = [];
  const missing = new Map<string, State>();
  const unanswered = new Set<string>();
  /** Who is signed in, with which wallet. Each has the same account. */
  const who = { user: 'ann', wallet: ANN };
  const heard = new Set<() => void>();
  /** Which answer belongs to a key never changes once all of them are written down, and every state asks for hundreds of them again. */
  const found = new Map<string, (typeof answers)[number] | undefined>();
  let among = 0;
  const answerTo = (key: string) => {
    const asked = who.user === 'ann' ? key : key.replaceAll(who.wallet, ANN).replaceAll(`:${who.user}`, ':ann');
    if (among !== answers.length) found.clear();
    among = answers.length;
    if (!found.has(asked))
      found.set(
        asked,
        answers.find((it) => it.key.test(asked)),
      );
    return found.get(asked);
  };
  /** As the real one counts: while it stands still, no read says anything new, and nobody has to ask each of them. */
  const changes = { count: 0 };
  const forget = (one: { now: unknown }): void => {
    changes.count += 1;
    one.now = null;
  };
  const toldTo = (value: unknown): unknown =>
    who.user === 'ann' || !value
      ? value
      : JSON.parse(JSON.stringify(value).replaceAll(ANN, who.wallet).replaceAll('"ann"', `"${who.user}"`));
  const NO = { ok: false, reason: 'unreachable', message: 'TEST couldn’t be read.' };
  /** One read under one key. Each state is one object for as long as it stands, as in the real one. */
  const at = (key: string, polled = false) => {
    let one = stores.get(key);
    if (!one) stores.set(key, (one = { of: answerTo(key)?.of ?? '', told: new Set(), now: null, at: Date.now() }));
    const mine = one;
    const make = () => {
      const found = answerTo(key);
      if (!found) unanswered.add(key);
      const how = found ? (missing.get(found.of) ?? missing.get('*') ?? 'read') : 'loading';
      if (how !== 'old') mine.at = Date.now();
      const asOf = new Date(mine.at).toISOString();
      if (polled)
        return how === 'read' || how === 'old'
          ? { value: toldTo(found!.value), at: mine.at, ...(how === 'old' ? { late: true } : {}) }
          : how === 'failed'
            ? { missing: 'unread', why: 'TEST couldn’t be read.' }
            : { missing: 'loading' };
      if (how === 'read' || how === 'old')
        return {
          data: found!.bare ? toldTo(found!.value) : { value: toldTo(found!.value), asOf, slippageCapBps: { known: true, value: '50' } },
          failure: how === 'old' ? NO : null,
        };
      return { data: null, failure: how === 'failed' ? NO : null };
    };
    return {
      snapshot: () => (mine.now ??= make()),
      watch: (tell: () => void) => (mine.told.add(tell), () => void mine.told.delete(tell)),
    };
  };
  return {
    /** Until nothing is being drawn any more, however long this machine takes for it. */
    async drawn() {
      for (let still = 0; still < 8; still = turns.size ? 0 : still + 1) await new Promise((done) => void turn(done));
    },
    answers,
    unanswered,
    changes,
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
      for (const tell of Array.from(heard)) tell();
    },
    /** Another answer to what these keys ask, from now on. */
    tell(key: string, value: unknown) {
      const one = answers.find((it) => it.key.test(key))!;
      one.value = value;
      for (const [asked, it] of stores)
        if (answerTo(asked) === one) {
          forget(it);
          for (const tell of Array.from(it.told)) tell();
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
          forget(one);
          for (const tell of Array.from(one.told)) tell();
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
  venueRead: (key: string) => ({ subscribe: w.at(key).watch, getSnapshot: w.at(key).snapshot, changes: w.changes }),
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
// A timed-out setup can still be awaiting imports or a draw when the suite closes.
const roots: Root[] = [];
const stopFeeds: (() => void)[] = [];
let ended = false;
const unmount = () => {
  const failures: unknown[] = [];
  const closeScreens = roots.splice(0).map((root) => () => root.unmount());
  for (const close of [...closeScreens, ...stopFeeds.splice(0).reverse()]) {
    try {
      close();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Failed to unmount test screens');
};
/** Does it, and waits until React has drawn what came of it. */
const act = async (work: () => unknown): Promise<void> => {
  if (ended) throw new Error('The screen check has already ended.');
  await work();
  await w.drawn();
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
  { symbol: 'AVAX-USDC', mark: '21.35', tick: '0.01', lot: '0.01', most: 1, day: ['20.9', '21.8', '20.4', '310000'] },
  { symbol: 'LINK-USDC', mark: '14.62', tick: '0.01', lot: '0.01', most: 1, day: ['15.1', '15.3', '14.4', '270000'] },
  { symbol: 'AAVE-USDC', mark: '148.7', tick: '0.01', lot: '0.001', most: 1, day: ['144.2', '149.9', '143.1', '190000'] },
  { symbol: 'UNI-USDC', mark: '6.125', tick: '0.001', lot: '0.01', most: 1, day: ['6.31', '6.44', '6.02', '120000'] },
  { symbol: 'LTC-USDC', mark: '81.4', tick: '0.01', lot: '0.001', most: 1, day: ['80.1', '82.6', '79.3', '95000'] },
  { symbol: 'XRP-USDC', mark: '2.115', tick: '0.001', lot: '0.1', most: 1, day: ['2.06', '2.18', '2.03', '410000'] },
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
    // The last one is so new that it has no past yet.
    LISTED.slice(0, -1).map((m) => [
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
say('wallet', 'next-money-wallets:ann', { connections: [], made: null });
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
// The exchange works nothing off over time for them.
say('orders', `next-over-time:${ME}`, []);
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
// with the account, for nobody can say what of it is theirs without it
say('account', `next-lending:${ME}`, null);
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
// "You can spend" is nothing in a frozen account, so it is said once this is read.
say('spending', 'next-freeze:ann', { frozen: false, reason: null, since: null });
say('spending', 'next-broken:ann', { case: null });
say('rules', 'next-money-pools:ann', null);
say('spending', 'next-protected-where:ann', { places: [] }, true);
say('spending', 'alone:ann:money', { runs: [] }, true);
// Nothing else runs here, and nothing that belongs here is down.
say('spending', 'next-next-door', { value: [], away: [], asOf: ago(0) }, true);
say('moves', /^next-passage:/, {
  network: 'Base Sepolia',
  chainId: 84532,
  from: Date.parse(ago(300 * DAY)),
  whole: 1_000,
  coins: null,
  rows: [],
  costs: [],
});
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
say('rang', 'next-inbox:ann', { items: [], cursor: null, unread: 0 }, true);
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

/** A receipt shows its figures only in the account that sent the order, so each account that stands here gets its own. */
function OfWhoSent({ plug, draw }: { plug: Plug; draw: (scope: string) => JSX.Element }): JSX.Element {
  useLive(plug.noticeScope ?? NOT_YET);
  const scope = scopeOf(plug);
  return <Fragment key={scope}>{draw(scope)}</Fragment>;
}
/** A card that is drawn on the desk itself, here on a desk of its own, so that its words are read with its box. */
function Within({ children }: { children: (root: Element) => ReactNode }): JSX.Element {
  const [root, set] = useState<Element | null>(null);
  return <div ref={set}>{root && children(root)}</div>;
}

/** The same person one bad hour later: BTC fell to its stop loss, SOL was turned round; now a long without stop loss loses, and one that wins is covered for a part. The day's limit is passed. */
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
    // So many that the small ones are told together.
    ...(
      [
        ['AVAX', '4.2'],
        ['LINK', '3.5'],
        ['AAVE', '0.31'],
        ['UNI', '5.8'],
        ['LTC', '0.27'],
        ['XRP', '6.1'],
      ] as const
    ).map(([asset, total]) => ({ asset, free: total, locked: '0', total })),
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
  const lay = history.accountValue.value;
  const worth = {
    asset: 'USDC',
    pnl: yes([...history.pnl.value.slice(0, -1), { at: ago(0), value: '-12.4' }]),
    // The lists explain what lies there since then, or the app would wait for them: $147.25 left four minutes ago, so that much more lay there before.
    accountValue: yes([...lay.slice(0, -2), { ...lay.at(-2)!, value: '12518.15' }, { at: ago(0), value: '11801' }]),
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
/** Somebody calm: dollars, one trade at 1× without a stop loss, an order that is filled for a part, and three trades that ended. */
function calm(): void {
  const of = (list: string) => `${list}:${ME}`;
  nothingYet();
  has('5261.4', '1005', '-38.6', [
    [40, '5300'],
    [6, '5310.5'],
    // What was traded and bought since then makes it $5,261.40, so the lists explain that.
    [2, '5401.7'],
    [0, '5261.4'],
  ]);
  w.tell('ask:balances', [
    { asset: 'USDC', free: '4256.4', locked: '1005', total: '5261.4' },
    { asset: 'SOL', free: '0.9', locked: '0', total: '0.9' },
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
    // A coin that was bought here in two parts, one of them within the last day, of which some was sold.
    ['c9', 'SOL-USDC', 'sell', '150.4', '0.6', 45, '5.88', '1.5', '0.07'],
    ['c7', 'BTC-PERP', 'buy', '49050', '0.01', 60, null, '0.01', '0.22'],
    ['c6', 'BTC-PERP', 'buy', '50550', '0.01', 900, null, '0', '0.23'],
    ['c10', 'SOL-USDC', 'buy', '143.2', '0.5', 1100, null, '1', '0.05'],
    ['c8', 'SOL-USDC', 'buy', '139.4', '1', 2200, null, '0', '0.1'],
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
  w.tell('next-wallet:TEST', { ok: true, unread: ['ETH'], rows: [{ symbol: 'USDC', token: UP.deposit.token, amount: '717.17' }] });
  w.tell('next-day-limit:TEST', { ...NO_RULE, active: { limit: '500', mode: 'blocking' }, today: null });
}

// ---------------------------------------------------------------- the screens

const nothing = (): undefined => undefined;
type View = readonly [name: string, draw: () => JSX.Element];
/** A second page of the same part, which says next to nothing that the first doesn't. */
const BRIEF =
  /^(glass|phone) (coin BTC|done (open|margin|protect|buy a coin|cancel)|sure (no stop|open without a stop|more margin|buy a coin|close, stop to entry|close at a price)|send .* 100|shift trading wallet 100|deal SOL-PERP c-stop|line f5)$/;
async function screens(plug: Plug) {
  // The desk by its own door first, as in the app: some of its parts load each other, and side by side one was now and then drawn before it was there.
  await import('./ui/desk');
  const [
    { ColIs, HouseIs },
    { useAsset },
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
    import('./ui/columns/pieces'),
    import('./ui/glass/stage'),
    import('./ui/columns/pages'),
    import('./ui/columns/times'),
    import('./ui/glass'),
    import('./ui/phone'),
    import('./ui/phone/sheet').then(async (m) => {
      await m.moreSheetsHere();
      return m;
    }),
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
    { k: 'order', id: 'c-part' },
    { k: 'line', id: 'f3' },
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
    { k: 'deal', market: 'SOL-PERP', id: 'c-stop' },
    { k: 'deal', market: 'ETH-PERP', id: 'c-cut' },
    { k: 'told', words: 'TEST words', good: true },
    { k: 'account' },
    { k: 'add' },
    { k: 'people' },
    { k: 'shift', from: 'trading', to: 'wallet', amount: '100' },
  ] as Parameters<typeof PageOf>[0]['page'][];
  if (ended) throw new Error('The screen check has already ended.');
  const times = new Times(plug);
  stopFeeds.push(() => times.close());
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
  const box = { id: 'TEST', w: 900, h: 600, chosen: {}, choose: nothing, show: nothing } as never as {
    id: never;
    w: number;
    h: number;
    chosen: object;
    choose(): void;
    show(): void;
  };
  const nameOf = (page: { k: string }) => Object.values(page).join(' ');
  const [holding, waits, snapshot, saidWas, price, answer, shared, take] = await Promise.all([
    import('./ui/desk/after/Holding'),
    import('./ui/desk/waits').then(async (list) => ({ ...list, ...(await import('./ui/desk/waits/cards')) })),
    import('./ui/desk/parts/Snapshot'),
    import('./ui/desk/after/SaidWas'),
    Promise.all([import('./ui/desk/parts/PriceStudy'), import('./ui/desk/parts/PriceCard')]).then(([of, card]) => ({ ...of, ...card })),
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
            <Within>
              {(root) => <price.PriceStudy m={m} point={{ x: 0, y: 0, price: id === 'BTC-PERP' ? '47900' : '3010', root }} />}
            </Within>
            <price.StopHistory m={m} anchor="3127" stop="3030" side="long" />
          </>
        ) : null;
      },
    ]),
    ['risks', () => <waits.RiskList />],
    [
      'receipt',
      () => {
        const t = useOne<readonly object[]>(plug.trades, (all) => all.find((x) => (x as { closedAt: number | null }).closedAt));
        return t ? <saidWas.TradeReceipt trade={t} /> : null;
      },
    ],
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
    ...THEIRS.map(([code, trade]): [string, () => JSX.Element | null] => [
      `shared ${trade.market}`,
      () => <shared.SharedTrade raw={`${location.origin}/home#take=${code}`} />,
    ]),
    ...['what did i pay in fees', 'am i safe', 'what happened while i was away', 'my win rate', 'how much funding did i pay this week'].map(
      (text): [string, () => JSX.Element] => [`answer ${text}`, () => <answer.Answer text={text} clear={nothing} />],
    ),
  ];
  const [{ WouldIs }, { Would }, forms, pro, last, { ReadSum }, take2, { EndsFoot, DraftSum, MoneySum, WhatSum }] = await Promise.all([
    import('./ui/glass/would-is'),
    import('./ui/glass/would-here'),
    import('./ui/phone/forms'),
    import('./ui/phone/pro'),
    import('./ui/desk/parts/LastVisit'),
    import('./ui/glass/read-told'),
    import('./ui/desk/parts/TakeOver'),
    import('./ui/glass/sums'),
  ]);
  /** Each product keeps its own draft in the app: here a form of another page would write into theirs. */
  const [glassWould, phoneWould] = [new Would(), new Would()];
  const [{ Laddered }, { MarketPeek }, { Door }, { default: Desktop }, review, moved, strip, { DepthCost }] = await Promise.all([
    import('./ui/desk/Laddered'),
    import('./ui/desk/parts/PeekCard'),
    import('./ui/glass/door'),
    import('./ui/desk'),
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
  /** The answer to a ladder of which one order didn't go. */
  const Placed = () => {
    core.useFeed(plug.positions);
    const draft = drafts.find(([name]) => name === 'ladder')![1],
      each = ['2,900', '2,975', '3,050'].map((at, i) => ({
        market: 'ETH-PERP',
        words: `TEST words ${at}`,
        state: i ? 'done' : 'refused',
        placed: i > 0,
      }));
    return (
      <Laddered
        out={{ ...filled, orders: ['o-1', 'o-2'], parts: each } as never}
        sealed={{ draft, preview: plug.preview(draft) } as never}
        close={nothing}
      />
    );
  };
  /** What stands beside the list of markets, under the hand. */
  const Peek = () => {
    const [root, set] = useState<Element | null>(null);
    return <div ref={set}>{root ? <MarketPeek id={'SOL-PERP' as MarketId} x={0} y={0} root={root} /> : null}</div>;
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
    ['glass stories', () => onDesk(inHouse(<Lines draw={(one) => <Told line={one} />} />))],
    ['glass stories of trades', () => onDesk(inHouse(<Lines what="trades" draw={(one) => <Told line={one} />} />))],
    ...drafts
      .filter(([name]) => !/^(close all|flip|no stop|more margin|cancel|change)$/.test(name))
      .map(([name, draft], i): View => [
        `glass if ${name}`,
        () =>
          i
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
        inHouse(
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
      ] as Parameters<typeof PageOf>[0]['page'][]
    ).map((page, i): View => [`column room ${page.k} ${i}`, () => inHouse(<PageOf page={page} />)]),
    // Where the phone draws a page as the glass does, once is enough.
    ...drafts.flatMap(([name, draft]): View[] => [
      [`glass sure ${name}`, () => inHouse(<Stage {...room} trail={[{ k: 'sure', draft }]} />)],
      ...(/^(close, stop to entry|close at a price|buy a coin|more margin|cancel|change)$/.test(name)
        ? []
        : ([[`phone sure ${name}`, () => inHouse(<Sheet page={{ k: 'sure', draft }} />)]] satisfies View[])),
      [`desk sure ${name}`, () => onDesk(<review.Review key={(drawn += 1)} draft={draft} close={nothing} accepted={nothing} />)],
    ]),
    ...outs.flatMap(([name, draft, out]): View[] => {
      const page = (scope: string) => ({ k: 'done' as const, draft, out, words: 'TEST words', scope });
      return [
        [`glass done ${name}`, () => inHouse(<OfWhoSent plug={plug} draw={(scope) => <Stage {...room} trail={[page(scope)]} />} />)],
        ...(/^(close all|open|buy a coin)$/.test(name)
          ? ([
              [`phone done ${name}`, () => inHouse(<OfWhoSent plug={plug} draw={(scope) => <Sheet page={page(scope)} />} />)],
            ] satisfies View[])
          : []),
      ];
    }),
    ['desk moved', () => onDesk(<moved.Moved out={{ ...filled, parts }} close={nothing} />)],
    ['desk day left', () => onDesk(<moved.LeftToday />)],
    ['desk ladder placed', () => onDesk(<Placed />)],
    ['desk peek', () => onDesk(<Peek />)],
    ['glass door', () => inHouse(<Door plug={plug} go={nothing} near={nothing} />)],
    ['desk waits', () => onDesk(<Waits />)],
    ['glass read', () => inHouse(<ReadSum />)],
    ['phone close BTC', () => inHouse(<forms.CloseForm id="BTC" market="BTC-PERP" share="0.5" at={0} />)],
    ['phone close SOL', () => inHouse(<forms.CloseForm id="SOL" market="SOL-PERP" at={0} />)],
    ['phone pro BTC', () => inHouse(<pro.Pro page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'short', amount: '900' }} at={0} />)],
    [
      'phone pro ETH',
      () =>
        inHouse(
          <pro.Pro page={{ k: 'trade', id: 'ETH', market: 'ETH-PERP', side: 'long', amount: '500', at: '3050', stop: '2980' }} at={0} />,
        ),
    ],
    ['desk last', () => onDesk(<Last />)],
    ['desk guest', () => onDesk(<take2.GuestAccount />)],
    ['desk whole', () => <Desktop plug={plug} version={1 as never} />],
    ['glass home', () => <Glass plug={plug} />],
    ['phone home', () => <Phone plug={plug} />],
    [
      'glass own home',
      () =>
        inHouse(
          <WouldIs.Provider value={glassWould}>
            <GlassHome under={false} dock={null} />
          </WouldIs.Provider>,
        ),
    ],
    [
      'phone own home',
      () =>
        inHouse(
          <WouldIs.Provider value={phoneWould}>
            <PhoneHome under={false} />
          </WouldIs.Provider>,
        ),
    ],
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
    // The columns draw their pages as the phone does, and the phone these two as the glass.
    ...pages.flatMap((page): View[] => [
      [`glass ${nameOf(page)}`, () => inHouse(<Stage {...room} trail={[page]} />)],
      ...(/^trades$|^deal .*(:f[46]|c-stop|c-cut)|^order c-part|^line f[17]/.test(
        /^(order|line|deal)$/.test(page.k) ? nameOf(page) : page.k,
      )
        ? []
        : ([[`phone ${nameOf(page)}`, () => inHouse(<Sheet page={page} />)]] satisfies View[])),
    ]),
    [
      'column worth',
      () =>
        inHouse(
          <ColIs.Provider value={{ lane: 'home', at: 0, pick: null, span: 1, rows: 90, next: null, from: null }}>
            <PageOf page={{ k: 'worth' }} />
          </ColIs.Provider>,
        ),
    ],
    // The whole desk stands on BTC, with its list, its book, its trades, its order box and the open positions.
    ...(
      [
        ['book', 'SOL-PERP'],
        ['book', 'ETH-PERP'],
        ['ticket', 'SOL-PERP'],
      ] as const
    ).map(([kind, market]): View => {
      const Panel = desk[kind];
      return [`desk ${kind} ${market}`, () => onDesk(<Panel market={market} {...box} />)];
    }),
    ...deskParts.map(([name, Part]): View => [`desk ${name}`, () => onDesk(<Part />)]),
    ...(['account', 'orders', 'history', 'funding'] as const).map((kind): View => {
      const Panel = desk[kind] as (props: object) => JSX.Element;
      return [`desk ${kind}`, () => onDesk(<Panel {...{ ...box, market: 'BTC-PERP' }} />)];
    }),
  ];
  const [{ ToldSum, asked }, { toldOf }] = await Promise.all([import('./ui/glass/asked'), import('./ui/glass/stage-told')]);
  /** The answer in the box where they typed. */
  const Answered = ({ text }: { text: string }) => {
    core.useFeed(plug.positions);
    const told = asked(plug, text, false) ?? toldOf(plug, text);
    return told ? <ToldSum x={told as never} /> : null;
  };
  /** Pages that say much of what the others say as well. They stand for a while only, since every page that stands is drawn again in every state. */
  const more: View[] = [
    ...['what is btc', 'what is sol', 'what is eth', 'what did i make this week', 'what did i make this month'].map((text): View => [
      `glass answer ${text}`,
      () => inHouse(<Answered text={text} />),
    ]),
    [
      'desk sure protect all',
      () =>
        onDesk(
          <review.Review
            draft={{ do: 'protect all', stops: [{ market: 'SOL-PERP', stop: '158' as Dec }] }}
            close={nothing}
            accepted={nothing}
          />,
        ),
    ],
    ...(
      [
        { k: 'worth' },
        { k: 'trades' },
        { k: 'next' },
        { k: 'activity' },
        { k: 'place', where: 'trading' },
        { k: 'order', id: 'o-lim' },
        { k: 'people' },
      ] as Parameters<typeof PageOf>[0]['page'][]
    ).map((page): View => [
      `column wide ${nameOf(page)}`,
      () =>
        inHouse(
          <ColIs.Provider value={{ lane: 'home', at: 0, pick: null, span: 2, rows: 90, next: null, from: null }}>
            <PageOf page={page} />
          </ColIs.Provider>,
        ),
    ]),
  ];
  const brief = ([name]: View): boolean => BRIEF.test(name);
  return { views: views.filter((one) => !brief(one)), more: [...more, ...views.filter(brief)], times, asked, toldOf };
}
/**
 * Lets time go by, from one timer to the next, and the clock stands still while React draws what came of each. Moved on in one go, it ran ahead of the
 * drawing by as much as the machine was slow, and a countdown that began with a draw told another second.
 */
const quiet = async (ms = 400): Promise<void> => {
  let over = false;
  await act(() => void setTimeout(() => (over = true), ms));
  while (!over) await act(() => vi.advanceTimersToNextTimerAsync());
  // Whatever else is due at that same moment.
  await act(() => vi.advanceTimersByTimeAsync(0));
};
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
  'how far to liquidation',
  'why can’t i withdraw',
  'how much is held back',
  'are my positions protected',
  'which have no stop loss',
  'how much did my trades lose this week',
  'what happened while i was away',
  'what is liquidation',
  'which trades have no stop',
  'how much would i make if my target hits',
  'how is my sol',
  'how is my btc doing',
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
  'how much usdc do i have',
  'how much usdc is in my wallet',
  'how much funding do i pay a day',
  'which funding do i pay on sol',
  'how am i trading',
  'what did i make on eth',
  'how much eth did i buy',
  'what if everything falls 25%',
  'what if btc falls 60%',
  'my trades',
  'my best day',
  'my worst week',
  'my best month',
  'what did i make on doge',
  'what did i make this year',
  'what did i make in 3 days',
  'how much is btc',
  'how did eth do this month',
  'why is btc up',
  'how much cash do i have',
  'how much money is in spending',
  'how much does funding cost me a day',
  'how much do my trades cost me a day',
  'how is crypto today',
  'which did better, sol or eth',
  'how much risk do i have',
  'what did i pay for eth',
];

// ---------------------------------------------------------------- what a screen tells

interface Said {
  /** The words a figure stands beside, every number in them as #: "BTC · Exit" in a table, its own sentence, or else the last words before it. */
  readonly words: string;
  /** The figures it tells there, in their order. */
  readonly figures: string;
}
type Seen = ReadonlyMap<string, { readonly said: readonly Said[]; readonly lines: readonly string[]; readonly dashed: readonly string[] }>;
const FIGURE = /[+−-]?\$?\d[\d,]*(?:\.\d+)?(?:[KMB]\b)?%?×?/g;
/** Not a count: it has a sign of money or percent, or it is written as a price. */
const MONEY = /[$%×.,]/;
/** Dates and times are no figures of an account. */
const CLOCK =
  /\b\d{1,2}:\d\d(:\d\d)?\b|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*( \d{4})?\b|\b(November|December) \d{4}\b|\b\d+ (s|min|h|hours?|minutes?|days?)\b|0x[0-9a-f…]+|http\S+/gi;
/** What can be pressed in it, in its order, and looked for only as far as somebody asks: most of them want the first that is new. */
function* pressable(at: Element): Generator<HTMLElement> {
  for (const one of at.childNodes) {
    if (!(one instanceof Element)) continue;
    const button = one instanceof HTMLButtonElement;
    if (
      (button && !one.disabled) ||
      (!button && one instanceof HTMLElement && (one.tagName === 'SUMMARY' || one.getAttribute('role') === 'tab'))
    )
      yield one;
    yield* pressable(one);
  }
}
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();
const masked = (text: string): string => plain(text.replace(CLOCK, '~').replace(FIGURE, '#'));
/** Kept between two figures that touch, until each of them is a #. */
const APART = '\u0000';
/**
 * What the walk calls a button: its texts side by side without a space, as they are drawn. "3,400" beside "8.7%" would then read as "3,4008.7%", and how many
 * digits each has would decide what that is. So they are kept apart, and each is one # of its own.
 */
const calledAs = (one: Element): string => {
  let text = '';
  const walk = (at: Node): void => {
    if (at.nodeType !== 3) return at.childNodes.forEach(walk);
    const part = at.textContent!;
    text += (/\d$/.test(text) && /^\d/.test(part)) || /\d[KMB]$/.test(text) ? APART + part : part;
  };
  walk(one);
  return masked(`${one.getAttribute('aria-label') ?? ''} ${text}`).replaceAll(APART, '');
};
/** Digits drawn apart ("$14,168" and ".73", or a box for each) are one figure. */
const joined = (texts: readonly string[]): string[] => {
  const all: string[] = [];
  let apart = false;
  for (const text of texts) {
    const before = all.at(-1) ?? '',
      digit = /^(\d|[,.%])$/.test(text),
      goesOn: boolean = (/^[+−]?\$?[\d,]+$/.test(before) && /^\.\d+$/.test(text)) || (digit && (apart || /^[+−]?\$$/.test(before)));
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
    it = {
      rest,
      own: /[A-Za-z]/.test(rest),
      figures: figures?.some((one) => MONEY.test(one)) || /^\d+$|\d (BTC|ETH|SOL|USDC)\b/.test(line) ? figures!.join(' ') : null,
    };
    parsed.set(line, it);
  }
  return it;
};
function readFrom(box: Element | string[]) {
  const said: Said[] = [],
    lines: string[] = [],
    dashed: string[] = [];
  let words = '',
    texts: string[] = [],
    cell: Element | null = null;
  const take = (all: readonly string[], under: string | null): void => {
    for (const line of joined(all).map(plain).filter(Boolean)) {
      const { rest, own, figures } = parse(line);
      lines.push(line);
      if (own && !under) words = rest;
      if (/^[–…-]$/.test(line)) dashed.push((under ?? words).slice(0, 70));
      if (figures) said.push({ words: (under ?? (own ? rest : words)).slice(0, 70), figures });
    }
  };
  // An answer consists only of text. Feed the same text nodes to the same reader without constructing a temporary DOM per question.
  if (Array.isArray(box)) {
    take(box, null);
    return { said, lines, dashed };
  }
  // Read each table's headings and each row's symbol once per snapshot. Either may change on the next draw.
  const headers = new Map<Element, NodeListOf<Element>>();
  const rowNames = new Map<Element, string>();
  const flush = (): void => {
    const row = cell?.closest('tr');
    const table = row && cell?.closest('table');
    let under: string | null = null;
    if (row && table) {
      let heads = headers.get(table);
      if (!heads) headers.set(table, (heads = table.querySelectorAll('thead th')));
      const head = heads[[...row.children].indexOf(cell!)]?.textContent;
      if (head) {
        let name = rowNames.get(row);
        if (name === undefined) rowNames.set(row, (name = /[A-Z]{3,}/.exec(row.textContent!)?.[0] ?? ''));
        under = name + ' · ' + plain(head);
      }
    }
    take(texts, under);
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
  return { said, lines, dashed };
}

// ---------------------------------------------------------------- what is true

/*
 * The figures that stand beside each words, as the app told them when this was written; the main ones were worked out by hand from the account above. Every
 * number in the words is a #, every time a ~. Where one kind of page tells another figure beside the same words, its name stands behind the @.
 *
 * Whoever changes what a page says is told of it here. If the new figure is right, worked out from the account and not read off the page, write all of these
 * lines again with `TOLD=write node_modules/.bin/vitest run src/next/laws-told.test.tsx`, format the file, and look at each line that changed: a wrong
 * figure is written down as gladly as a right one.
 */
const TRUE_NOW = `
 @ column wide → 1.2
 @ desk a → 3127.5
 @ desk holding → $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 154.33 | 7011.11 | 149.04 | 1.2
 @ desk market → 50,250 | 3,127.4
 @ desk ticket → 151.31
 @ glass add → 6,543.21 | 1.2
 @ glass alert → 52,000 | 45,225 | 1.2
 @ glass answer → 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 −$2.29 | 14 −$64.53 | 15 +$80.05 | 16 −$2.90 | 13 | 15
 @ glass exit → 56,000 | 49,500 | 47,100 | 133.7 | 152.06 | 49,748 | 148.18
 @ glass margin → 16.59
 @ glass order → 2,911.6 | 2,971
 @ glass people → 6,543.21 | 1.2
 @ glass send → 0.01 | 6,543.21 | 1.2
 @ glass shift → 6,543.21 | 1.2
 @ glass swap → 0.01 | 1.5625
 @ glass taken → 123.45
 @ glass trade → 148.27 | 154.33 | 2,135.58 | 8,542.33 | 1.2 | 3,189.9 | 3189.9
 @ phone alert → 1.2
 @ phone coin → $151.30 | $3,127.4 | $50,250
 @ phone exit → 152.06 | 148.18 | 158.76
 @ phone home → $14,168.73
 @ phone money → 1.2
 @ phone order → 2911.6
 @ phone own → $14,168.73
 @ phone people → 1.2
 @ phone pin → $14,169 | +0.52%
 @ phone send → 1.2
 @ phone there → +$297.50 | $14,466.23 | −$535.50 | $13,633.23 | −$145.10 | $14,023.63 | −$16.93 | $14,151.80 | +$380.53 | $14,549.25
 · Buy @ desk a → 0.00 | 0.02 | 0.20
 · Buy @ desk market → 0.00 | 0.02 | 0.20
 · Buy @ desk ticket → 0.00 | 0.06 | 0.36 | 0.84
 · Buy @ desk whole → 0.00
 · Distance → −5.10% | +0.70% | −10.10% | −2.30% | −15.10% | 0.00% | −2.40% | −7.10% | −12.10% | −17.10%
 · High @ desk market → 50,250 | 50,602 | 49,094 | 47,084 | 44,572 | 3,127.4 | 3,149.3 | 3,055.5 | 2,930.4 | 2,774.0
 · High @ desk price → 50,602 | 49,094 | 50,250
 · Hours → 1 | 4 | 8 | 12 | 24 | 48 | 72
 · Low @ desk market → 50,250 | 49,044 | 48,190 | 47,687 | 46,682 | 44,170 | 41,657 | 45,175 | 42,662 | 40,150 | 3,127.4 | 3,052.3 | 2,999.2 | 2,967.9 | 2,905.4 | 2,749.0 | 2,592.6 | 2,811.5 | 2,655.2 | 2,498.8
 · Low @ desk price → 47,687 | 45,175 | 42,662 | 50,250 | 49,044 | 46,682 | 44,170 | 41,657
 · Sell @ desk a → 0.00 | 0.16
 · Sell @ desk market → 0.00 | 0.16
 · Sell @ desk ticket → 0.00 | 0.26 | 0.68
 · Sell @ desk whole → 0.00
 · Size @ desk a → $5.00K | $25.0K | $100K | $250K
 · Size @ desk market → $25.0K | $100K | $500K | $1.00M | $5.00K | $250K
 · Size @ desk ticket → $1.00K | $5.00K | $10.0K | $25.0K
 · Size @ desk whole → $25.0K | $100K | $500K | $1.00M
# → # SOL → $875.00 6.25
# # won @ asked how → 2, 1 | 1, 0
# # won @ asked my → 2, 1 | 1, 1
# # won @ asked what → 2, 1 | 1, 1
# # won @ glass answer → 2, 1
# BTC @ desk whole → 0.0099 | 0.17 | +263.50
# BTC @ glass coin → 0.085
# BTC @ glass deal → 0.17 | 0.11
# BTC @ glass home → 0.085
# BTC @ glass trade → 0.0425 | 0.17
# BTC @ phone coin → 0.17 | $8,542.50 | 0.085
# BTC @ phone deal → 0.17
# BTC @ phone home → 0.17 | $8,542.50 | 0.085
# BTC @ phone pro → 0.01791 | 0.01782 | 0.01756 | 0.01764
# BTC @ phone sure → 0.085 | 0.0297 | 0.17
# BTC at # @ glass activity → 0.11 47,010
# BTC at # @ glass done → 0.085 50,250
# BTC at # @ glass home → 0.17 48,700
# BTC at # @ glass line → 0.11 47,010
# BTC at # @ glass stories → 0.17 48,700
# BTC at # @ phone activity → 0.17 48,700 | 0.11 47,010 | −$66.22 | 0.11 46,450
# BTC at # @ phone home → 0.17 48,700 | 0.11 47,010 | −$66.22 | 0.11 46,450
# BTC at # @ phone line → 0.11 47,010
# BTC at # · fee # @ glass deal → 0.17 48,700 $3.73 | 0.11 46,450 $2.29 | 0.11 47,010 $2.33 | −$63.93
# BTC at # · fee # @ phone deal → 0.17 48,700 $3.73
# BTC open, # → 0.17 5× | 50,250 | +2.53%
# BTC · # → 0.0425 $2,135.58 | 0.17 $8,542.33 | 0.17 $8,713.35 | 0.00117 $59.97 | 0.00002 $1.03
# BTC, # @ glass coin → 0.17 $8,543 | +$263.50 | +15.9%
# BTC, # @ glass deal → 0.17 $8,542.50
# BTC, # @ glass exit → 0.17 $8,543 | +$263.50 | +15.9%
# BTC, # @ glass home → 0.17 $8,543 | +$263.50 | +15.9%
# BTC, # @ glass trade → 0.17 $8,543 | +$263.50 | +15.9%
# ETH @ asked how → 0.0321
# ETH @ column room → 0.0121
# ETH @ desk a → 0.1555 | 0.1598
# ETH @ desk shared → 1.0124
# ETH @ desk whole → 1.0124
# ETH @ glass deal → 1.4
# ETH @ glass send → 0.0321 | 0.0221 | 0.01
# ETH @ glass trade → 0.159 | 0.1598 | 0.0319 | 0.1567
# ETH @ phone home → 0.0321 | $100.39 | +$1.97 | +2.00%
# ETH @ phone own → 0.0321 | $100.39 | +$1.97 | +2.00%
# ETH @ phone pro → 0.1639 | 0.1598 | 0.1567 | 0.1575
# ETH @ phone send → 0.01 | 0.0321 | 0.0221 | 0.008025 | 0.024075 | 0
# ETH @ phone sure → 0.2227 | 0.3026 | 0.4
# ETH already waiting → 0.83 | 1.0527 | 1.1326
# ETH at → 2.25 | 3,126.5
# ETH at # @ glass activity → 1.4 3,190.5
# ETH at # @ glass done → 0.15 3,127.5
# ETH at # @ glass line → 1.4 3,190.5
# ETH at # @ glass stories → 1.4 3,190.5
# ETH at # @ phone activity → 1.4 3,190.5 | +$83.94 | 1.4 3,127.7
# ETH at # @ phone done → 0.15 3,127.5
# ETH at # @ phone home → 1.4 3,190.5 | +$83.94 | 1.4 3,127.7
# ETH at # @ phone line → 1.4 3,190.5
# ETH at # · fee # → 1.4 3,127.7 $1.97 | 1.4 3,190.5 $2.01 | +$85.91
# ETH · # @ phone home → 1.0161 $3,177.85
# ETH · # @ phone taken → 1.0161 $3,177.85
# ETH · # @ phone trade → 0.159 $497.27 | 0.6957 $2,175.80 | 0.8628 $2,644.40 | 0.8387 $2,570.53 | 0.0167 $51.18
# ETH, # → 0.5009 −$123.45
# SOL @ asked how → 6.25
# SOL @ desk ticket → 3.3 | 3.28 | 312.19 | 279.91 | $42,347.58 | 187.32 | $28,339.64 | 3.74 | $565.82
# SOL @ desk whole → 23 | −48.30
# SOL @ glass coin → 11.5
# SOL @ glass deal → 23
# SOL @ glass done → 1.98
# SOL @ glass if → 1.9731117
# SOL @ glass line → 6.25
# SOL @ glass markets → 11.5
# SOL @ glass swap → 0.6577039 | 0.014
# SOL @ glass trade → 0.64 | 0.66 | 0.38
# SOL @ phone coin → 23 | $3,479.90 | 11.5
# SOL @ phone deal → 23
# SOL @ phone home → 6.25 | $945.00 | −$28.75 | −2.95% | 23 | $3,479.90 | 11.5
# SOL @ phone own → 6.25 | $945.00 | −$28.75 | −2.95%
# SOL @ phone sure → 46
# SOL @ phone swap → 0.6577039 | 0.39994
# SOL at # @ glass done → 1.98 151.22
# SOL at # @ glass line → 23 149.20
# SOL at # @ glass stories → 23 149.20
# SOL at # @ phone activity → 23 149.2 | 6.25 140
# SOL at # @ phone done → 1.98 151.22
# SOL at # @ phone home → 23 149.2 | 6.25 140 | 23 149.20
# SOL at # · fee # → 23 149.20 $1.54
# SOL held → 6.25 | +$94.50
# SOL open, # → 23 7× | 151.30 | −3.07%
# SOL you own @ glass exit → 6.25
# SOL you own @ phone exit → 6.25 | 151.20 | −2.95%
# SOL · # → 9.59 $1,467.27 | 14.79 $2,262.87 | 14.38 $2,200.14 | 0.28 $42.84
# SOL, # @ glass coin → 23 $3,480 | −$48.30 | −9.9%
# SOL, # @ glass deal → 23 $3,479.90
# SOL, # @ glass exit → 23 $3,480 | −$48.30 | −9.9%
# SOL, # @ glass margin → 23 $3,480 | −$48.30 | −9.9%
# SOL, # @ glass markets → 23 $3,480 | −$48.30 | −9.9%
# SOL, # @ glass trade → 23 $3,480 | −$48.30 | −9.9%
# SOL, ~ → 6.25
# USDC @ asked what → 60.5
# USDC @ asked when → 60.5
# USDC @ asked where → 60.5
# USDC @ phone send → $717.17
# USDC available in trading → $6,543.21
# USDC available in your wallet → $717.17
# USDC in vaults at the exchange isn’t counted → 404.04
# USDC to Hyperliquid → 1
# a day @ glass home → $1,000
# a day @ glass markets → $1,000
# a day @ phone coin → +$0.50 | −$0.41
# a day @ phone home → −$0.41 | +$0.50
# a usual day → 1.1× | 0.9× | 0.7×
# above now → 10.4%
# above the mark price now → 4.4% | 0.5% | 1% | 2% | 3% | 5% | 11.4%
# above the price now → 12.4% | 5% | 10% | 15% | 25% | 50%
# added → 0.4
# and # → −3.4% +2.8%
# arrived in trading → $2,814.40
# at # @ glass activity → 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450 | −$1.97 | +$85.91 | −$2.29 | −$63.93
# at # @ glass home → 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450
# at # @ glass stories → 23 149.20 | −$1.54 | 0.17 48,700 | −$3.73 | 1.4 3,127.7 | −$1.97 | 1.4 3,190.5 | +$85.91
# at worst, if it rises # → $465.42 10.9%
# away @ asked how → 10.9% | 61.5%
# away @ asked when → 10.9% | 61.5%
# away @ asked where → 61.5%
# away @ glass trade → 3.0% | −$15.47 | 2.6% | 6.3% | 10.4% | −$15.57 | −$3.11 | 98.1% | +$97.79 | 60.3% | 100.0% | +$99.66 | 99.2% | +$490.32 | +$499.54 | −$15.41
# below now @ glass coin → 11.6% | 6.3%
# below now @ glass home → 6.3%
# below now @ glass markets → 11.6%
# below the mark price now → 1.5% | 6.3% | 1% | 2% | 3% | 5% | 8% | 1.0%
# below the price now → 7.4% | 11.6% | 2% | 3% | 5% | 8% | 12% | 2.0%
# came in → $2,814.40
# can come out → $16.59
# can go @ glass add → $717.17 | $6,543.21
# can go @ glass home → $817.55 | $717.17
# can go @ glass money → $817.55 | $717.17
# can go @ glass people → $717.17 | $6,543.21
# can go @ glass send → $717.17 | $6,543.21
# can go @ glass shift → $717.17 | $6,543.21
# can leave now → $7,360.76
# each @ phone activity → +$83.94 | −$66.22
# each @ phone home → +$83.94 | −$66.22
# ended, # won @ phone coin → +$83.94 | −$66.22
# ended, # won @ phone home → −$66.22 | +$83.94
# ended, ~ @ glass coin → +$83.94 | −$66.22
# ended, ~ @ glass home → −$66.22 | +$83.94
# fee @ glass activity → $1.54 | $3.73 | $1.97 | $2.29
# fee @ glass home → $1.54 | $3.73 | $1.97 | $2.29
# fee @ phone activity → $1.54 | $3.73 | $1.97 | $2.29
# fee @ phone home → $1.54 | $3.73 | $1.97 | $2.29
# for one, or press on the chart → 151.20
# free → $7,011.11 | 15% | 20% | 30% | 50%
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10% | 10.0%
# if it only fills at # @ desk a → −$17.45 3,034.3 | −$18.14 3,221.7 | −$15.51 3,222.0
# if it only fills at # @ desk ticket → −$18.15 155.87 | −$15.49 155.88 | −$1,716.59 155.87 | −$1,539.10 155.87 | −$1,029.99 155.87 | −$20.57 155.87
# in fees in the last ~ → −$15.47
# in funding in the last ~ → −$0.52
# in funding this week → −$0.52
# in ~ → $71.52
# is on its way to your wallet → $60.50
# levels → 400.0 | 300.0
# lines → −$2.29 | +$12.62 | +$80.05 | −$64.53
# losing trade, # together → 1 −$48.30
# of # → 0 0.83
# of # BTC → 0.085 0.17 | 0.0425 0.17
# of # SOL @ phone close → 5.75 23 | 1.2 23
# of # ended between # and # → 8 10 −3.4% +2.8% | 8 10 +0.3% +6.5% | 8 10 +6.5% +7.2%
# of # filled @ glass order → 0 0.83 | −5% | −2% | −1% | +1% | +2% | +5%
# of # won @ glass activity → 15 | +$80.05
# of # won @ glass home → 15 | +$80.05
# of # won @ phone activity → +$83.94 | −$66.22
# of # won @ phone home → +$83.94 | −$66.22
# of everything you have @ glass coin → 6.7% | $945.00 | −$28.75 | −2.95% | 0.7% | $100.39 | +$1.97 | +2.00%
# of everything you have @ glass home → 0.7% | $100.39 | +$1.97 | +2.00%
# of everything you have @ glass markets → 6.7% | $945.00 | −$28.75 | −2.95%
# of it can leave now → $7,360.76
# open → +$215.20
# open trades, # together → 2 +$215.20
# opened at # @ desk a → −$10.27 3,127.5 | −$10.56 3,127.3
# opened at # @ desk ticket → −$10.59 151.29 | −$1,006.90 151.27 | +$1,600.69 150.54 | −$902.38 151.27 | −$603.09 151.28 | −$12.00 151.29
# short @ phone money → $800 | $1,600 | $2,400
# times → −$0.45
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4 | 2.2 | 4.1
# times as far → 1 | 3
# to # → 46,852 51,807 | 2,915.9 3,224.3 | 141.07 155.99 | 19.91 22.01 | 13.63 15.07 | 138.64 153.31 | 5.711 6.315 | 75.90 83.92
# to your wallet → $60.50
# usual @ phone coin → 1.1× | 0.7× | 0.9×
# usual @ phone home → 0.9× | 1.1× | 0.7×
# went into your SOL short. → $50.00
# winning trade, # together → 1 +$263.50
# · With each order → 2,800.0
#, # of # @ glass activity → 50% 1 2
#, # of # @ glass home → 50% 1 2
#, amount → 25% | 50% | 75%
#, close → 25% | 50% | 75%
#, risk → 0.5% | 1% | 2% | $61.72 | $123.45 | $246.91
#, loss at the stop loss → 0.5% | 1% | 2% | 3%
#, put into this trade → 15% | 20% | 30% | 50%
#, worth → 25% | 50% | 75%
#, you pay → 25% | 50% | 75%
#, you sell → 25% | 50% | 75%
#d @ desk funding → −$0.52
#d @ desk history → $15.47
#h → 48,620 | 50,990
#h change @ desk market → +2.53% | +2.00%
#h change @ desk whole → +2.53%
#h close #. Arrows move it, Enter reviews. → 1 46,500
#h high @ desk a → 3,161.2 | +1% | 3,158.7 | +$4.31 | −$5.58 | −$5.39
#h high @ desk ticket → 158.40 | −$215.22
#h high @ desk whole → 50,990 | +$380.35
#h low @ desk a → 3,021.9 | −5% | 2,971.0 | +$24.44 | +$24.62
#h low @ desk ticket → 149.90 | −$19.61
#h low @ desk whole → 48,620 | −$22.33
#h range → 149.90 | 158.40
#h volume @ desk market → $913M | $455M
#h volume @ desk peek → $87.4M
#h volume @ desk whole → $913M
#… SOL → 11.528809 | 46.116238 | 47.306902 | 46.829974
% free → 10% | 25% | 50%
%, one month would need at least @ phone money → $3,200
, # in fees @ glass home → $1.00
, # in fees @ glass money → $1.00
, # of equity from now if it fills at the stop loss. → 4.6%
, # of equity. → 3.8%
, coin @ glass done → 151.20 | −2.95%
, coin @ glass home → 148.70 | +3.12% | 14.62 | −3.18%
, coin @ glass swap → 151.20 | −2.95%
, or press on the chart → 1 | 2 | 3 | 5 | 10 | 25 | 20 | 40 | 7
, since you got in → +$561.00 | −$280.58 | −$248.40 | +$441.60
. At the entry limit of #: → 3,143.1 | +$56.41
. From your entry: @ glass sure → −$140.30 | +$573.31 | −$206.01 | +$208.21 | +$1,146.63
. From your entry: @ glass trade → −$210.44 | +$859.97
. If the stop loss only fills at #: → 159.58 | −$192.46 | 2,979.9 | −$37.10 | 46,629 | −$116.62 | 2,772.0 | −$61.74
. If you get in at #: → 3,127.5 | −$26.92 | 50,251 | −$95.18
. Only dollars can leave → $945.00
. The whole trade: → −$383.22
A calm day: none of # moves twice as far as usual @ glass home → 5
A calm day: none of # moves twice as far as usual @ glass markets → 5 | 2
A long of # pays → $1,000
A trade of # each way → $1,000, | $0.55
AAVE @ glass home → 148.70 | +3.12% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
AAVE @ glass markets → 148.70 | +3.12% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
AAVE, # a usual day → 1.1× | 148.70 | +3.81%
AAVE, # traded @ phone home → $190K | 148.70 | +3.12%
AAVE, # traded @ phone markets → $190K | 148.70 | +3.12% | +6.38% | +3.81%
AVAX @ glass home → 21.35 | +2.15% | 0.8 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
AVAX @ glass markets → 21.35 | +2.15% | 0.8 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
AVAX, # a usual day → 0.8× | 21.35 | +3.81%
AVAX, # traded @ phone home → $310K | 21.35 | +2.15%
AVAX, # traded @ phone markets → $310K | 21.35 | +2.15% | +6.38% | +3.81%
Aave # → +3.12%
Aave @ glass alert → +3.12%
Aave @ glass coin → +3.12%
Aave @ glass done → +3.12%
Aave @ glass exit → +3.12%
Aave @ glass home → +3.12% | 1.1× | +3.1%
Aave @ glass if → +3.12% | 1.1×
Aave @ glass margin → +3.12%
Aave @ glass markets → +3.1% | +3.12%
Aave @ glass order → +3.12%
Aave @ glass own → +3.12% | 1.1×
Aave @ glass share → +3.12%
Aave @ glass sure → +3.12%
Aave @ glass swap → +3.12%
Aave @ glass taken → +3.12%
Aave @ glass trade → +3.12%
Aave @ phone coin → 148.70 | +3.12%
Aave @ phone home → 148.70 | +3.12%
Aave, the coin itself → 148.70 | +3.12%
Add # of margin to your SOL short. The exchange then closes it by forc → $50 169.98 167.86
After reserve → $7,011.11
Alert → 52,000 | 46,900 | 160.00 | 2,900.0 | 130.00
Alert not sure if saved: ETH → 3,400.0 | 8.7%
All it costs, fees included → $0.19 | $0.06 | $0.12 | $0.15 | $0.91 | $0.07 | $0.59 | $3.77 | $0.25 | $1.06 | $0.24 | $2.30 | $0.01 | $0.05
Ask # # BTC @ phone pro → 50,254, 120 | 50,253, 90 | 50,252, 60 | 50,251, 30
Ask #, # ETH @ phone pro → 3,127.8 120 | 3,127.7 90 | 3,127.6 60 | 3,127.5 30
At stop loss, after fees @ phone pro → −$11.87 | −$342.17 | −$10.41 | −$10.56 | −$15.43 | −$15.45 | −$17.99
At take profit @ phone pro → +$490.32 | +$499.59
Available after @ phone pro → $6,830.60 | $6,831.50 | $7,011.11
BTC @ phone pro → 50,254 | 120 | 50,253 | 90 | 50,252 | 60 | 50,251 | 30 | 50,250 | 300 | 180
Bid # # BTC @ phone pro → 50,249, 40 | 50,248, 80 | 50,247, 120 | 50,246, 160
Bid #, # ETH @ phone pro → 3,127.3 40 | 3,127.2 80 | 3,127.1 120 | 3,127.0 160
ETH @ phone pro → 3,127.8 | 120 | 3,127.7 | 90 | 3,127.6 | 60 | 3,127.5 | 30 | 3,127.4 | 300 | 180
Equity @ glass sure → $12,345.67 | $12,343.24 | $12,338.66 | $12,341.38 | $12,345.26 | $12,344.82
All of it now → +$259.32 | −$49.91
All of them, fees inside @ phone activity → +$17.72
All of them, fees inside @ phone home → +$17.72
All your places together → $14,168.73
Amount @ glass add → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass home → $100 | $500 | $1,000 | $5,000
Amount @ glass money → $100 | $500 | $1,000 | $5,000
Amount @ glass people → $20 | $50 | $100 | $200 | $500 | $1,000 | $5,000
Amount @ glass send → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass shift → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass stories → $60.50 | $2,814.40
Amount @ phone send → 25% | 50% | 75%
Amount @ phone shift → 25% | 50% | 75%
Amount: # @ phone send → 0.01
Amount: # @ phone shift → 1.2
Arrives @ glass add → $99.00 | $6,542.21
Arrives @ glass home → $60.00 | $1.20
Arrives @ glass if → $120.00 | $249.00
Arrives @ glass money → $60.00 | $1.20
Arrives @ glass people → $99.00 | $6,542.21
Arrives @ glass send → $99.00 | $6,542.21
Arrives @ glass shift → $100.00 | $99.00 | $6,542.21
Arrives @ phone shift → $100.00 | $179.29 | $1,634.80 | $717.17 | $6,542.21 | $60.00 | $59.00 | $1.20 | $0.20
Ask @ desk a → 3,127.5
Ask · Limit at # → 151.31 | 151.32 | 151.33 | 151.34 | 3127.5 | 3127.6 | 3127.7 | 3127.8
Asks → 43%
Asks for your OK: close half of BTC → 46,500 | 7.5%
At @ column wide → −5% | −2% | −1% | +1% | +2% | +5%
At @ phone order → −5% | −2% | −1% | +1% | +2% | +5%
At @ phone there → 52,000 | +3.48% | 46,900 | −6.67% | 160.00 | +5.75% | 2,900.0 | −7.27% | 130.00 | −14.08%
At a price → 3,127.4 | 50,250 | 151.30
At stop loss @ desk a → −$10.56 | −$10.41 | −$10.27
At stop loss @ desk ticket → −$13.07 | −$10.41 | −$1,235.55 | −$1,107.80 | −$741.36 | −$14.81
At stop loss from now · est. after fees → −$71.65 | −$259.22
At stop loss → −$10.27
At stop loss from entry → −$314.80
At stop loss · after fees → −$123.00
At market, at most # → 3,143.1
At most # can come out: the exchange wants # kept in this trade. → $16.59 $497.13 | $16.59
Limit price @ glass trade → $1235 | 10 | 20 | 7 | 1 | 25
Limit price @ phone swap → +5.8% | +1% | +2% | +3% | +5% | +2.0% | +1.0% | −2.0% | −1% | −2% | −3% | −5% | −1.0%
Limit price @ phone close → +5.8% | +1% | +2% | +3% | +5% | +2.0% | +1.0% | −2.0% | −1% | −2% | −3% | −5% | −1.0%
Limit price @ phone trade → +1.1% | +2.0% | −2.0%
Limit price, a price: # → 154.22 | 152.71
Limit price @ glass order → 6.9%
Limit price, a price: # @ phone close → 149.79 | 148.27 | 154.22 | 152.71
Limit price, a price: # @ phone swap → 148.18 | 149.69 | 154.22 | 152.71
Limit price, a price: # @ phone trade → 3064.9 | 154.22 | 152.71
At take profit → +$1,829.34 | +$293.55
At take profit from entry → +$1,195.53
At the entry limit of # → 3,143.1 | +$56.41
At this price → 3,400.0 | 8.7%
Est. fee @ phone pro → $0.50 | $0.13 | $0.28 | $0.23
Est. fill @ phone pro → 50,249 | 50,251 | 3,127.3
From @ phone pro → +1.0% | 0.0%
From, a price: # @ phone pro → 3158.7 | 3127.8
How much of the most you can use · # @ phone pro → 3% | 10% | 7% | 0%
Last price # @ phone pro → 50,250 | 3,127.4
Leverage @ phone pro → 5 | 1×
Limit # · # @ phone pro → 1 50,753 | 0.00592 | 2 51,256 | 0.00585 | 3 51,758 | 0.00579 | 1 3,158.7 | 0.0528 | 2 3,190.0 | 0.0522 | 3 3,221.2 | 0.0517 | 0.00887 | 2 51,758 | 0.00869 | 0.0791 | 2 3,221.2 | 0.0776 | 1 50,254 | 0.00597 | 2 51,006 | 0.00588 | 1 3,127.8 | 0.0533 | 2 3,174.5 | 0.0525
Limit @ phone pro → −2.5% | −0.5% | −1% | −2% | −5% | 0.0% | +0.5% | +1% | +2% | +5%
Limit price → 3,200.0
At worst @ asked what → −$288.40
At worst @ glass if → +$541
Limit price: # @ phone pro → 3127.5
Liq. price @ phone pro → 12,512 | 46,079 | 46,078 | 46,991 | 46,753
Long # open @ phone pro → 0.17 | 50,250 | +2.53%
Margin @ phone pro → $180.01 | $499.90 | $179.11 | $499.78 | $497.25 | $0.00 | $499.84 | $499.82 | $499.91
Order value @ phone pro → $899.96 | $499.90 | $895.47 | $499.77 | $499.74 | $900.00 | $899.98 | $499.83 | $499.82 | $899.61 | $499.91
Orders @ phone pro → 3 | 2
Spread # @ phone pro → 50,249 | 40 | 50,248 | 80 | 50,247 | 120 | 50,246 | 160 | 1 | 0.2 | 3,127.3 | 3,127.2 | 3,127.1 | 3,127.0 | 0.1 | 240 | 400
Stop loss # · from now → 158.00 | −$156.10 | 47,100 | −$269.96
Stop loss @ desk a → 3,189.9 | 3,190.1 | −$10.41 | +1% | +2% | +3% | +5% | 3,064.9 | −$10.27 | −$10.56
Stop loss @ glass trade → −$404.93
Stop loss @ phone pro → +2.0% | −2.3% | −6.3% | +1% | +2% | +3% | +5% | +4.0% | +5.1% | +5.0%
Stop loss @ phone trade → +2.6% | −2.0% | −2.2%
Stop loss at #, estimated from now → 158.00 | −$156.10
Stop loss covers → 3.3 | 312.19 | 279.91 | 187.32 | 3.74 | 0.17
Stop loss price: # → 3,221.2 | 158.96 | 155.84 | 3221.2 | 3,033.6 | 47,100
Stop loss, a price: # @ phone pro → 3190.1 | 3189.9 | 3285.6
Stop loss, not set yet → −$156.10
Stop loss # · about → 3,010.0 | 2,800.0 | −$53.28 | −$26.92
Stop loss # · this order, about → 47,100 | −$95.18
Stop loss # · what it covers → 47,100 | −$326.23
Stop loss @ desk whole → 47,100 | −$280.59
Stop loss @ glass coin → 133.70 | −$40.44 | 47,100 | −$539.91
Stop loss @ glass home → 47,100 | −$539.91
Stop loss @ glass markets → 133.70 | −$40.44
Stop loss @ glass share → 47,100
Stop loss @ glass sure → −$269.96 | −$53.28 | −$26.92 | −$95.18
Stop loss @ phone coin → 133.70 | −$40.44 | 11.6% | −$539.91
Stop loss @ phone home → −$539.91 | 133.70 | −$40.44 | 11.6%
Stop loss @ phone share → 47,100
Stop loss at # estimated → 47,100, | −$95.18
Stop loss at # estimated from now @ glass if → 47,100, | −$269.96 | −$539.91
Stop loss at # estimated from now @ phone sure → 47,100, | −$269.96
Stop loss at #, estimated → 3,010.0 | 2,800.0 | −$53.28 | −$26.92
Stop loss set at # → 47,100
Stop loss, a price: # → 3064.9 | 3057.8 | 2996.7
Stop loss, from now → 47,100 | −$539.91 | 6.3%
Available @ desk a → $7,313.18
Available @ desk account → $7,011.11
Available @ desk holding → $7,011.11 | $0.00
Available @ desk market → $6,611.61
Available @ desk sure → $7,011.11 | $7,862.92 | $6,977.02 | $6,711.77 | $6,961.11
Available @ desk ticket → $7,011.11
Available @ desk whole → $7,011.11
Available after @ desk ticket → $6,939.74 | $6,940.18 | $6,939.77 | $254.85 | $953.85 | $2,958.30 | $6,930.23
Available after @ desk whole → $6,911.33
Available now # → $7,011.11
Avalanche # → +2.15%
Avalanche @ glass alert → +2.15%
Avalanche @ glass coin → +2.15%
Avalanche @ glass done → +2.15%
Avalanche @ glass exit → +2.15%
Avalanche @ glass home → +2.15% | 0.8× | +2.2%
Avalanche @ glass if → +2.15% | 0.8×
Avalanche @ glass margin → +2.15%
Avalanche @ glass markets → +2.2% | +2.15%
Avalanche @ glass order → +2.15%
Avalanche @ glass own → +2.15% | 0.8×
Avalanche @ glass share → +2.15%
Avalanche @ glass sure → +2.15%
Avalanche @ glass swap → +2.15%
Avalanche @ glass taken → +2.15%
Avalanche @ glass trade → +2.15%
Avalanche @ phone coin → 21.35 | +2.15%
Avalanche @ phone home → 21.35 | +2.15%
Avalanche, the coin itself → 21.35 | +2.15%
Average if all fill → 2,973.8
Average loss @ desk history → −$66.22
Average loss @ glass activity → −$66.22
Average loss @ glass home → −$66.22
Average loss @ phone activity → −$66.22
Average loss @ phone home → −$66.22
Average trade @ desk history → +$8.86
Average trade @ glass activity → +$8.86
Average trade @ glass home → +$8.86
Average trade @ phone activity → +$8.86
Average trade @ phone home → +$8.86
Average win @ desk history → +$83.94
Average win @ glass activity → +$83.94
Average win @ glass home → +$83.94
Average win @ phone activity → +$83.94
Average win @ phone home → +$83.94
B @ glass activity → +$263.50
B @ glass home → +$263.50
BTC #, ETH # → +2.5% +2.0% | +6.4% +6.4% | +3.8% +3.8%
BTC #, SOL # → +2.5% −3.1% | +6.4% +6.4% | +3.8% +3.8%
BTC @ desk whole → 50,250 | +2.53%
BTC @ glass activity → 0
BTC @ glass door → 50,250 | +2.53% | 2
BTC @ glass home → 0 | 50,250 | +2.53% | 0.9 | +6.4% | +3.8% | −29% | 2.8% | 100 | −$0.41 | 2025
BTC @ glass markets → 50,250 | +2.53% | 0.9 | +6.4% | +3.8% | −29% | 2.8% | 100 | −$0.41 | 2025
BTC @ phone close → 25% | 50% | 75%
BTC @ phone home → 5
BTC @ phone own → 5
BTC stop loss → 47,100 | −$539.91 | 6.3%
BTC stop loss @ desk whole → 0.17
BTC bought @ column room → −$63.93
BTC bought @ column wide → −$63.93
BTC bought @ glass home → $8,279.00
BTC bought @ glass line → −$66.22
BTC bought @ phone home → $8,279.00
BTC closed: # at # @ desk moved → 0.17 50,249
BTC closed: # at # @ glass done → 0.17 50,249 | +$258.51
BTC closed: # at # @ phone done → 0.17 50,249 | +$258.51
BTC cost you most: # → −$70.40
BTC funding @ column room → −$0.14 | −$0.15 | −$0.16
BTC funding @ column wide → −$0.14 | −$0.15 | −$0.16
BTC funding @ glass activity → −$0.16
BTC funding @ glass home → −$0.16
BTC funding @ phone activity → −$0.16 | −$0.14 | −$0.15
BTC funding @ phone home → −$0.16
BTC is nearest: its price has to fall # → 61.5%
BTC long → +$263.50 | $1,708.50
BTC long # @ asked my → 5× | +$263.50
BTC long # @ asked open → 5× | +$263.50
BTC long # @ asked which → 5× | +$263.50
BTC long # @ phone exit → 5× | 50,250 | +2.53%
BTC long # @ phone home → 5× | 50,250 | +2.53%
BTC long #, at # @ asked how → 5× $19,344.27
BTC long #, at # @ asked when → 5× 19,344
BTC long #, at # @ asked where → 5× 19,344
BTC long, # → $8,542.50 | 5×
BTC long, # so far · BTC long, # so far → +$263.50 +$263.50
BTC long, stop loss at # → $47,100
BTC long, to its stop loss → −$539.91
BTC moved down at least # from the daily open on # of the last # compl @ desk market → 3.10% 0 89 3.10% 0 89
BTC moved down at least # from the daily open on # of the last # compl @ desk whole → 6.27% 0 89 6.27% 0 89
BTC short #, ending not known → −$66.22
BTC short, ~ → −$66.22
BTC take profit @ desk whole → 0.17
BTC target → 55,500 | +$887.31 | 10.4%
BTC trades → −$70.40
BTC with a line at # → 47,000
BTC ±#, ETH ±# → 2.8% 2.8%
BTC ±#, SOL ±# → 2.8% 2.8%
BTC · Amount → −$0.14 | −$0.15 | −$0.16 | −$3.73 | −$63.93 | −$2.29
BTC · At stop → −$293.58
BTC · Average loss → −$66.22
BTC · Average trade → −$66.22
BTC · Distance → 78.5%
BTC · Entry @ desk history → 46,450
BTC · Entry @ desk last → 48,700
BTC · Entry @ desk whole → 48,700
BTC · Exit → 47,010
BTC · Fee → $3.73 | $2.33 | $2.29
BTC · Filled @ desk history → 0.17
BTC · Filled @ desk last → 0
BTC · Filled @ desk orders → 0
BTC · Liquidation @ desk a → 10,822
BTC · Liquidation @ desk whole → 19,344 | 61.5%
BTC · Margin @ desk a → $99.99
BTC · Margin @ desk whole → $1,708.50
BTC · Mark → 50,250
BTC · Market → 5
BTC · Unrealized PnL / ROE → +$263.50 | +15.9%
BTC · Price @ desk history → 48,700 | 47,010 | 46,450
BTC · Price @ desk last → 47,100 | 55,500
BTC · Price @ desk orders → 47,100 | 55,500
BTC · Profit factor → 0.00
BTC · Realized PnL → −$61.60
BTC · Result → −$66.22
BTC · Size @ desk a → 0.0099
BTC · Size @ desk history → 0.17 | 0.11
BTC · Size @ desk last → 0.17
BTC · Size @ desk orders → 0.17
BTC · Size @ desk whole → 0.17
BTC · Stop → 49,245
BTC · SL / TP → 47,100 | 55,500
BTC · Trades → 1
BTC · Value @ desk a → $497.48
BTC · Value @ desk last → $8,542.50
BTC · Value @ desk whole → $8,542.50
BTC · PnL → −$66.22
BTC · Win rate → 0.0%
BTC, # a usual day → 0.9× | 50,250 | +3.81%
BTC, # traded @ phone home → $913M | 50,250 | +2.53%
BTC, # traded @ phone markets → $913M | 50,250 | +2.53% | +6.38% | +3.81%
BTC, SOL: # so far. Show them · BTC, SOL: # so far. Show them → +$215.20 +$215.20 | 123.45 | 133.7
BTC-PERP → 5 | 0 | 2
BTCBTC · Amount → −$0.14 | −$0.15 | −$0.16
BTCC · Price → 46,500
BTCC · Side → −$189.18
BTCC · Size → 0.085
Bar: the middle # of past moves → 80%
Margin in use → $2,173.92
Behind your open positions → $2,173.92
Best → +$83.94
Best and worst @ phone coin → +$83.94 | −$66.22
Best and worst @ phone home → −$66.22 | +$83.94
Best day, to its high → +3.0%
Bid / ask → 50,249 | 50,251 | 3,127.3 | 3,127.5
Bid @ desk a → 3,127.3 | −1% | 3,096.1 | +$4.43 | −2.5% | 3,049.2 | +$11.93 | +$4.62 | +$12.11 | −$5.42
Bid · Limit at # → 151.29 | 151.28 | 151.27 | 151.26 | 3127.3 | 3127.2 | 3127.1
Bitcoin # → +2.53%
Bitcoin @ glass coin → +2.53%
Bitcoin @ glass done → +2.53%
Bitcoin @ glass exit → +2.53%
Bitcoin @ glass home → +2.53% | 0.9× | +2.5%
Bitcoin @ glass if → +2.53% | 0.9×
Bitcoin @ glass margin → +2.53%
Bitcoin @ glass markets → +2.5% | +2.53%
Bitcoin @ glass order → +2.53%
Bitcoin @ glass own → +2.53% | 0.9×
Bitcoin @ glass sure → +2.53%
Bitcoin @ glass swap → +2.53%
Bitcoin @ glass taken → +2.53%
Bitcoin @ glass trade → +2.53%
Bitcoin @ phone alert → 50,250 | +2.53%
Bitcoin @ phone coin → 50,250 | +2.53%
Bitcoin @ phone home → 50,250 | +2.53%
Bitcoin @ phone markets → 50,250 | +2.53% | +6.38% | +2.5% | +3.81%
Bitcoin is at # up # in ~ → 50,250, 2.53%
Bitcoin is up # in a week → 6.38%
Bitcoin is up # in ~. The reason isn’t known here → 2.53%
Bitcoin long # → 5× | 50,250 | +2.53%
Bitcoin stands # under its highest price → 29%
Bitcoin, future → 50,250 | +2.53%
Booked since ~ @ asked how → −$70.40 | −$1.61 | +$83.94
Booked since ~ @ asked what → −$1.61 | +$83.94
Bought → 6.25
Bought # SOL → 1.98
Bought at # → 140.00 | +$69.40
PnL after fees and funding → +$83.94 | −$66.22
Buy # @ glass coin → 0.83 | 2,911.6 | 6.9%
Buy # @ glass home → 0.83 | 2,911.6 | 6.9%
Buy # @ phone coin → 0.83 | 2,911.6 | 6.9%
Buy # BTC at market, at no more than #. It brings no stop loss of its  → 0.0297 50,502 0.17 0.1997 $326.23 5×
Buy # BTC at market, at no more than #. The added # BTC gets your auto → 0.0297 50,502 0.0297 47,100 $102.64 $95.18 50,251 46,629, $116.62 0.1997 5×
Buy # ETH @ asked open → 0.83
Buy # ETH @ column wide → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ glass home → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ glass if → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ glass next → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ glass order → 0.83
Buy # ETH @ glass own → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ glass told → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ phone done → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ phone home → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ phone next → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ phone order → 0.83
Buy # ETH @ phone own → 0.83 | 2,911.6 | 6.9%
Buy # ETH @ phone told → 0.83 | 2,911.6 | 6.9%
Buy # ETH at market, at no more than #. Stop loss at #: if it fires th → 0.2227 3,143.1 3,010 $30.40 $26.92 3,127.5 2,979.9 $37.10 3,400 4×
Buy back if the mark price rises to → 0.5% | 1% | 2% | 3% | 5%
Buy limit @ desk a → 2,911.6
Buying a coin → 0.045% | 0.015%
Buys → 0.6957 | 0.8628 | 0.8387 | 0.0167
By its price @ glass deal → +$87.92 | −$61.60
C → 50,250 | +0.00
Came in → +$2,814.40
Can leave now @ column wide → $6,543.21
Can leave now @ glass home → $6,543.21 | $13,290.67
Can leave now @ glass money → $6,543.21 | $13,290.67
Can leave now @ glass place → $817
Can leave now @ phone home → $7,360.76 | $6,543.21
Can leave now @ phone money → $7,360.76 | $6,543.21
Can leave now @ phone place → $6,543.21 | $817.55
Cancel selected ( → 0
Cancel your ETH order at #. → 2,911.6
Chainlink # → −3.18%
Chainlink @ glass alert → −3.18%
Chainlink @ glass coin → −3.18%
Chainlink @ glass done → −3.18%
Chainlink @ glass exit → −3.18%
Chainlink @ glass home → −3.18% | 1.1× | −3.2%
Chainlink @ glass if → −3.18% | 1.1×
Chainlink @ glass margin → −3.18%
Chainlink @ glass markets → −3.2% | −3.18%
Chainlink @ glass order → −3.18%
Chainlink @ glass own → −3.18% | 1.1×
Chainlink @ glass share → −3.18%
Chainlink @ glass sure → −3.18%
Chainlink @ glass swap → −3.18%
Chainlink @ glass taken → −3.18%
Chainlink @ glass trade → −3.18%
Chainlink @ phone coin → 14.62 | −3.18%
Chainlink @ phone home → 14.62 | −3.18%
Chainlink, the coin itself → 14.62 | −3.18%
Change stop at # → 157.00 | 3,057.8 | 2,996.7
Changed what you have by → +$2,814.40
Close → −$539.91
Close # of your # BTC long at market, at no less than #. At the price  → 0.085 0.17 49,747 $129.31
Close # positions at market: BTC long # and SOL short #. At the prices → 2 0.17 23 $202.39 2,911.6
Close everything → +$202.39
Close half of BTC @ desk waits → −$189.18
Close half of BTC @ glass sure → +$129.31
Close your BTC long at its entry and you’d still be down #. → $8.73
Close: # → 1.2
Closed → +$83.94
Closed, whole or in part @ asked how → +$26.32 | −$61.60
Closed, whole or in part @ asked my → +$26.32 | +$87.92
Closed, whole or in part @ asked what → +$26.32 | +$87.92
Closed, whole or in part @ glass answer → +$26.32
Closes → 0.085
Coins @ desk account → $945.00
Coins @ desk whole → $945.00
Coins @ glass home → $945.00 | 6.7%
Coins @ glass money → $945.00 | 6.7%
Coins, the middle one → +2.00%
Costs covered @ desk ticket → 149.04 | +$0.18
Costs covered @ desk whole → 48,752 | +$0.10
Cover the added # too → 0.0297
Cross · # @ desk a → 1×
Cross · # @ desk whole → 5×
Current exits @ desk ticket → +$122.15 | −5%
Current exits @ desk whole → −$172.19
Cut to # → $42,342.78
Day @ glass coin → −3.1% | +2.0% | +2.5%
Day @ glass exit → −3.1% | +2.5%
Day @ glass home → +2.5% | +3.1% | −3.2% | +2.0% | −3.1%
Day @ glass markets → −3.1%
Day @ glass swap → −3.1% | +2.0%
Day @ glass trade → +2.0% | +2.5% | −3.1%
Day by day. Enter shows what happened on it · Monday ~, # → −$64.53
Day by day. Enter shows what happened on it · Sunday ~, # → −$2.29
Day by day. Enter shows what happened on it · Today, # → −$2.90
Day by day. Enter shows what happened on it · Yesterday, # → +$80.05
Day limit · # left → $381.60
Dec @ glass activity → 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | −$2.29
Dec @ glass home → 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | −$2.29
Deposited → +$2,814.40
Dollars @ asked how → $12,345.67 | $717.17
Dollars @ asked what → $717.17
Dollars @ column room → 92.6%
Dollars @ column wide → 92.6% | $717.17 | $12,345.67
Dollars @ column worth → 92.6%
Dollars @ glass home → 92.6% | $717.17
Dollars @ glass if → 92.6%
Dollars @ glass money → $717.17
Dollars @ glass own → 92.6%
Dollars @ glass place → $12,345.67 | $717.17
Dollars @ glass worth → $13,123.34 | 92.6%
Dollars @ phone home → 92.6%
Dollars @ phone money → 92.6%
Dollars @ phone people → $717.17
Dollars @ phone place → $12,345.67 | $717.17
Dollars @ phone worth → 92.6%
Dollars in trading @ glass home → $12,345.67
Dollars in trading @ glass if → $12,345.67 | $12,343.24
Dollars in trading @ glass own → $12,345.67
Dollars in trading @ phone home → $12,345.67
Dollars in trading @ phone own → $12,345.67
Dollars in trading @ phone shift → $12,345.67 | $12,445.67 | $12,524.96 | $10,709.87 | $13,062.84 | $5,802.46 | $12,405.67 | $12,285.67 | $12,346.87 | $12,344.47
Dollars in trading then → $12,095.67
Dollars in your wallet @ column room → $779.68
Dollars in your wallet @ glass add → $717.17 | $816.17 | $7,259.38
Dollars in your wallet @ glass home → $717.17 | $657.17 | $715.97
Dollars in your wallet @ glass if → $717.17
Dollars in your wallet @ glass money → $717.17 | $657.17 | $715.97
Dollars in your wallet @ glass own → $717.17
Dollars in your wallet @ glass people → $717.17 | $816.17 | $7,259.38
Dollars in your wallet @ glass send → $717.17 | $816.17 | $7,259.38
Dollars in your wallet @ glass shift → $717.17 | $617.17 | $816.17 | $7,259.38
Dollars in your wallet @ phone home → $717.17
Dollars in your wallet @ phone own → $717.17
Dollars in your wallet @ phone shift → $717.17 | $617.17 | $537.88 | $2,351.97 | $0.00 | $7,259.38 | $657.17 | $776.17 | $715.97 | $717.37
Dollars in your wallet then → $597.17
E → 3,400.0 | 8.7%
ETH @ asked my → 3,400.0
ETH @ column wide → 0.0321
ETH @ desk sure → 2 | 2,975.0 | 0.1008 | 3 | 2,900.0 | 0.1034
ETH @ desk whole → 3,127.4 | +2.00%
ETH @ glass activity → 1
ETH @ glass home → 1 | 3,127.4 | +2.00% | 0.7 | +6.4% | +3.8% | −29% | 2.8% | 100 | −$0.41 | 2025
ETH @ glass markets → 3,127.4 | +2.00% | 0.7 | +6.4% | +3.8% | −29% | 2.8% | 100 | −$0.41 | 2025
ETH @ phone people → 0.0321
ETH @ phone send → 25% | 50% | 75%
ETH @ phone swap → 25% | 50% | 75%
ETH buy at # → 2,911.6
ETH buy order → 0.83
ETH long #, ending not known @ glass activity → +$83.94
ETH long #, ending not known @ glass home → +$83.94
ETH long, ~ → +$83.94
ETH moved down at least # from the daily open on # of the last # compl @ desk a → 2.00% 0 89 2.00% 0 89
ETH moved down at least # from the daily open on # of the last # compl @ desk market → 3.10% 0 89 3.10% 0 89
ETH moved up at least # from the daily open on # of the last # complet → 2.00% 0 89 2.00% 0 89
ETH sold @ column room → +$85.91
ETH sold @ column wide → +$85.91
ETH sold @ glass line → +$83.94
ETH · Amount → +$85.91 | −$1.97
ETH · At stop → −$10.50
ETH · Average trade → +$83.94
ETH · Average win → +$83.94
ETH · Entry → 3,127.7
ETH · Exit → 3,190.5
ETH · Fee → $2.01 | $1.97
ETH · Filled @ desk last → 0
ETH · Filled @ desk orders → 0
ETH · Margin @ desk a → $499.75
ETH · Margin @ desk whole → $499.75
ETH · Mark → 3,127.4
ETH · Price @ desk history → 3,190.5 | 3,127.7
ETH · Price @ desk last → 2,911.6
ETH · Price @ desk orders → 2,911.6
ETH · Realized PnL → +$87.92
ETH · Result → +$83.94
ETH · Size @ desk a → 0.159
ETH · Size @ desk history → 1.4
ETH · Size @ desk last → 0.83
ETH · Size @ desk orders → 0.83
ETH · Size @ desk whole → 0.159
ETH · Stop → 3,064.9
ETH · Trades → 1
ETH · Value @ desk a → $497.27
ETH · Value @ desk whole → $497.27
ETH · PnL → +$83.94
ETH · Win rate → 100.0%
ETH, # a usual day → 0.7× | 3,127.4 | +3.81%
ETH, # traded @ phone home → $455M | 3,127.4 | +2.00%
ETH, # traded @ phone markets → $455M | 3,127.4 | +2.00% | +6.38% | +3.81%
ETH-PERP → 3 | 1 | 2 | 7 | 4
Entry #. Arrows move it, Enter reviews. → 48,700
Entry @ desk holding → 48,700 | 0.17 | 149.20 | 23
Entry @ desk shared → 50,310
Entry @ desk ticket → 149.20 | −$3.50
Entry @ desk whole → 48,700 | −$8.74
Entry @ phone coin → 149.20 | 1.4% | 48,700 | 3.1%
Entry @ phone home → 48,700 | 3.1% | 149.20 | 1.4%
Equity # @ desk ticket → $12,345.36
Equity @ desk market → $11,946.17
Equity @ desk sure → $12,345.67 | $12,343.24 | $12,338.66 | $12,341.38 | $12,345.26 | $12,344.82
Equity over ~, low #, high #, change # → $13,211.01 $13,323.32 +$71.52
Est. fee → $6.62 | $0.32 | $0.23 | $2.35
Est. round trip @ desk a → $0.57 | $0.58
Est. round trip @ desk ticket → $0.62 | $61.98 | $39.69 | $0.70
Est. round trip @ desk whole → $0.57
Est. PnL → −$144.66
Estimated from now, including the exit fee. Not counted. # USDC in vau → 404.04
Estimated gain from now, including the exit fee @ glass exit → +$972.26
Estimated gain from now, including the exit fee @ phone exit → +$972.26 | +$422.27
Estimated loss from now, including the exit fee @ glass exit → −$156.10 | −$132.13 | −$539.91 | −$19.41 | −$90.00
Estimated loss from now, including the exit fee @ phone exit → −$156.10 | −$132.13 | −$19.41 | −$90.00
Estimated loss from now, including the exit fee @ phone home → −$539.91
Ethereum # → +2.00%
Ethereum @ asked how → $100.39
Ethereum @ asked what → $100.39 | +$1.97
Ethereum @ asked why → +$1.97
Ethereum @ column room → 0.7%
Ethereum @ column wide → 0.7%
Ethereum @ column worth → 0.7%
Ethereum @ desk answer → +$1.97
Ethereum @ glass alert → +2.00%
Ethereum @ glass away → +$1.97 | +2.0%
Ethereum @ glass coin → +2.00%
Ethereum @ glass done → +2.00%
Ethereum @ glass exit → +2.00%
Ethereum @ glass home → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 3,127.4 | $100.39
Ethereum @ glass if → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 3,127.4 | $100.39
Ethereum @ glass margin → +2.00%
Ethereum @ glass markets → +2.0% | +2.00%
Ethereum @ glass money → 0.0321 | 3,127.4 | +$1.97 | $100.39 | +2.00%
Ethereum @ glass own → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 3,127.4 | $100.39
Ethereum @ glass place → 0.0321 | $100.39 | +2.00%
Ethereum @ glass share → +2.00%
Ethereum @ glass sure → +2.00%
Ethereum @ glass swap → +2.00%
Ethereum @ glass trade → +2.00%
Ethereum @ glass worth → $100.39 | 0.7%
Ethereum @ phone coin → 3,127.4 | +2.00%
Ethereum @ phone home → +$1.97 | +2.0% | 3,127.4 | +2.00% | 0.7%
Ethereum @ phone markets → 3,127.4 | +2.00% | +6.38% | +2.0% | +3.81%
Ethereum @ phone money → 0.7%
Ethereum @ phone own → +$1.97 | +2.0%
Ethereum @ phone place → 0.0321 | $100.39 | +2.00%
Ethereum @ phone worth → 0.7%
Ethereum never fell # or more from the daily open in the last ~. @ phone home → 3.3%
Ethereum never fell # or more from the daily open in the last ~. @ phone taken → 3.3%
Ethereum never fell # or more from the daily open in the last ~. @ phone there → 7.3%
Ethereum never fell # or more from the daily open in the last ~. @ phone trade → 2.0% | 2.2%
Ethereum is at #, up # in ~ → 3,127.4 2.00%
Ethereum is up # in a month → 3.81%
Ethereum sold → $62.51
Ethereum, future → 3,127.4 | +2.00%
Everything you have @ glass home → $14,168.73 | +$73.49 | +0.52%
Everything you have @ glass money → $14,168.73
Everything you have @ glass own → $14,168.73 | +$73.49 | +0.52%
Everything you have @ phone home → $14,168 | 73 | +$73.49 | +0.52%
Everything you have @ phone own → $14,168 | 73 | +$73.49 | +0.52%
Everything you’d have → $14,466.23 | +$297.50 | $13,633.23 | −$535.50 | $14,023.63 | −$145.10 | $14,151.80 | −$16.93 | $14,549.25 | +$380.53
Everything, before fees → −$373 | +$637
Exchange fee → $0.32 | $0.20 | $0.68 | $0.14
Falls to → 47,000
Fee @ desk waits → $2.20
Fee @ glass activity → $2.01 | $2.33
Fee @ glass add → $1.00
Fee @ glass home → $3.73
Fee @ glass if → $2.35 | $0.48 | $2.17 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $1.00
Fee @ glass line → $2.01 | $1.54 | $0.60 | $2.33
Fee @ glass lines → $1.00
Fee @ glass people → $1.00
Fee @ glass send → $1.00
Fee @ glass shift → $1.00
Fee @ glass stories → −$1.00 | $1.54 | $3.73 | $2.01
Fee @ glass sure → $2.35 | $6.62 | $3.84 | $0.39 | $0.83 | $0.23 | $0.32
Fee @ phone home → $1.54 | $3.73
Fee @ phone line → $2.01 | $2.33
Fee @ phone shift → $1.00
Fee @ phone sure → $2.35 | $6.62 | $3.84 | $0.39 | $0.83 | $0.23 | $0.32
Fee inside it @ column room → $0.03
Fees @ asked how → $0.00 | −$13.18 | −$2.93 | −$15.47
Fees @ asked my → −$15.47 | −$7.71 | −$2.29
Fees @ asked what → −$13.18 | −$15.47 | −$7.71 | −$3.73 | $0.00
Fees @ column wide → −$15.47
Fees @ column worth → −$15.47
Fees @ glass activity → −$15.47
Fees @ glass answer → −$13.18 | −$15.47
Fees @ glass deal → −$3.73 | −$3.98 | −$1.54 | −$4.62
Fees @ glass home → −$15.47
Fees @ glass money → −$15.47
Fees @ glass read → −$13.18
Fees @ glass worth → −$15.47 | −$6.27
Fees @ phone deal → −$3.73 | −$1.54
Fees @ phone worth → −$15.47
Fees · Funding @ phone coin → −$1.61 | −$4.18
Fees · Funding @ phone home → −$4.18 | −$1.61
Filter activity: # → 1.2
For futures → $12,345.67
Free → $6,543.21 | 46.2%
Free to use @ glass margin → $7,011.11 | $6,961.11 | $7,021.11 | $7,027.70
Available @ glass sure → $7,011.11 | $7,862.92 | $6,977.02 | $6,711.77 | $6,961.11
Free to use @ phone margin → $7,011.11 | $6,961.11 | $7,021.11 | $7,027.70 | $7,012.31
Available @ phone sure → $7,011.11 | $7,862.92 | $6,977.02 | $6,711.77
Free to use after → $7,862.92 | $7,437.01 | $8,714.74
From entry → −$140.30 | −$206.01
From high → −29%
From now, # of your # trades can lose about # at the stop loss → 1 2 $539.91
From now: → −$70.00 | +$117.50 | −$109.38 | −$18.88
From the mark price now @ phone exit → +4.4% | +11.4% | −1.5% | +0.5% | +5.0% | −1.0%
From the mark price now @ phone home → −6.3%
From the price now @ phone alert → +3.5% | −10.0%
From the price now @ phone exit → −7.4% | +12.4% | −2.0% | +5.0%
From trading to your wallet → $60.50
From your entry @ glass exit → 149.20 | −$206.01 | 48,700 | +$1,231.58 | +$127.19 | −$280.59 | −$69.32 | +$169.32
From your entry @ phone exit → −$206.01 | +$1,231.58 | +$127.19 | −$69.32 | +$681.59 | +$169.32
From your entry @ phone home → −$280.59
From your entry @ phone sure → −$140.30 | +$573.31 | −$206.01 | +$208.21 | +$1,146.63
From your wallet to trading → $717.17
Funding @ asked how → $0.00 | −$0.52
Funding @ asked my → −$0.52 | −$0.16 | $0.00
Funding @ asked what → −$0.52 | −$0.16 | −$0.45 | $0.00
Funding @ column wide → −$0.52
Funding @ column worth → −$0.52
Funding @ desk answer → −$0.52
Funding @ desk market → +0.0017%
Funding @ desk whole → +0.0017%
Funding @ glass activity → −$0.52
Funding @ glass answer → −$0.52
Funding @ glass deal → −$0.45 | $0.00 | −$0.07
Funding @ glass home → −$0.52
Funding @ glass money → −$0.52
Funding @ glass stories → −$0.07 | −$0.45
Funding @ glass worth → −$0.52
Funding @ phone deal → −$0.45 | −$0.07
Funding @ phone worth → −$0.52
Funding of # trades → 2
Funding, past ~ @ desk holding → −$0.45 | −$0.07
Funding, past ~ @ desk market → −$0.45
Funding, past ~ @ desk whole → −$0.45
Furthest in ~ → 1.2
Futures → 0.055% | 0.025%
H → 50,250
High @ desk book → 158.40 | 3,161.2
High @ desk whole → 50,990
Highest ever @ glass coin → 211.82 | 4,378.4 | 70,350
Highest ever @ glass home → 70,350 | 208.18 | 20.47 | 4,378.4
Highest ever @ glass markets → 211.82
Highest, ~ → 70,350
Hour closes below → 46,500 | 0.085
Hourly · # bars @ desk book → −3.07% | +2.00%
Hourly · # bars @ desk whole → +2.53%
How many charts, now # → 50,250
Risk: # → 1.2
Hyperliquid @ column wide → $13,290.67
Hyperliquid @ column worth → $13,290.67
Hyperliquid @ glass worth → $13,290.67
Hyperliquid @ phone home → $13,290.67
Hyperliquid @ phone money → $13,290.67
Hyperliquid @ phone worth → $13,290.67
If Bitcoin falls #, you lose # → 10% $535.50 | 6.5% $535.50 | 60% $535.50
If Bitcoin rises #, you make # → 5.0% $427.13
If Ethereum falls #, you lose # → 7.3% $7.30
If Ethereum goes to zero, you lose # → $100.39
If Ethereum rises #, you make # → 100% $100.39
If SOL rises # → 5% | −$174.00
If SOL rises #, your short costs about # more than your SOL makes. → 10% $253
If Solana falls #, you make # → 14% $380.53 | 20% $586.61
If Solana rises #, you lose # → 20% $191.88
If every stop loss fires → −$539.91
If every take profit is reached → +$887.31
If everything falls #, you lose # → 10% $372.51 | 25% $269.82
If everything falls #, you’d lose about #. Of your trades, one would e → 10% $373
If everything goes to zero, you make # → $318.01
If it fires, your SOL makes @ glass exit → −$1.09 | −$40.44 | +$50.01
If it fires, your SOL makes @ phone exit → −$1.09 | +$50.01
Est. PnL at take profit → +$186.63 | +$116.40
If it gets there, your SOL makes → +$186.63
If the stop loss fires, # → +2.6% | −2.0% | −$10.50 | −2.2% | −$61.72 | −$60.93 | −$59.23 | −$1.18
If the stop loss only fills at # → 159.58 | −$192.46 | 2,979.9 | −$37.10 | 46,629 | −$116.62 | 2,772.0 | −$61.74
Est. PnL at stop loss # → 3,025.0 | −$123.45
If you get in at # → 3,127.5 | −$26.92 | 50,251 | −$95.18
In a day @ glass exit → −$98.17 | +$119.85 | −$294.20 | +$240.98 | −$32.55 | +$26.66
In a day @ glass swap → −$3.44 | +$2.82
In a day @ glass trade → −$17.22 | +$14.11 | −$14.11 | +$17.22 | −$2.82 | +$3.44 | +$0.04 | +$2.07 | −$0.03 | −$1.69
In a month @ asked btc → +3.81%
In a month @ asked how → +3.81% | +3.80%
In a month @ asked price → +3.81%
In a month @ asked should → +3.81%
In a month @ asked why → +3.80% | +3.81%
In a month @ asked will → +3.80%
In a week @ asked btc → +6.38%
In a week @ asked how → +6.38%
In a week @ asked price → +6.38%
In a week @ asked should → +6.38%
In a week @ asked why → +6.38%
In a week @ asked will → +6.38%
In a week @ glass exit → −$226.89 | −$11.21 | +$27.51 | +$556.97 | +$3.04 | +$61.61
In a week @ glass swap → +$0.32 | +$6.52
In a week @ glass trade → +$1.61 | +$32.60 | −$32.60 | −$1.61 | −$6.52 | −$0.32 | $0.00 | −$0.08 | −$0.19 | −$3.91
Entry price # @ glass coin → 149.20 | 48,700
Entry price # @ glass home → 48,700 | 149.20
Entry price # @ glass if → 48,700 | 149.20
Entry price # @ glass markets → 149.20
Entry price # @ glass own → 48,700 | 149.20
Entry price # @ phone coin → 149.20 | 48,700
Entry price # @ phone home → 48,700 | 149.20 | $151.30 | $3,127.4
Entry price # @ phone own → 48,700 | 149.20
Entry price @ glass coin → 149.20 | 48,700
Entry price @ glass deal → 48,700 | 3,127.7 | 149.20 | 46,450
Entry price @ glass exit → 149.20 | 48,700
Entry price @ glass home → 48,700
Entry price @ glass line → 3,127.7 | +2.0% | 46,450 | −1.2%
Entry price @ glass margin → 149.20
Entry price @ glass markets → 149.20
Entry price @ glass stories → 149.20 | 48,700 | 3,127.7
Entry price @ glass trade → 48,700 | 149.20
Entry price @ phone line → 3,127.7 | 46,450
In coins. Only dollars can be withdrawn → $945.00
In the last ~ → +$73.49
In this trade @ glass margin → $513.72 | $563.72 | $503.72 | $497.13
In this trade @ glass sure → $513.72 | $563.72
In this trade @ phone margin → $513.72 | $563.72 | $503.72 | $497.13 | $512.52
In this trade now → $513.72
In trading @ asked how → $12,345.67
In trading @ phone coin → 6.25 | $945.00 | −2.95%
In trading @ phone home → 6.25 | $945.00 | −2.95%
In your account at Hyperliquid. Only you can take it out → +$71.52
In your account at Hyperliquid. Only you can take it out @ column wide → $13,290.67 | +$71.52
In your account at Hyperliquid. Only you can take it out @ phone place → $13,290.67 | +$71.52
In your wallet @ asked how → $717.17
In your wallet @ phone coin → 0.0321 | $100.39 | +2.00%
In your wallet, coins and dollars @ column wide → $817.56
In your wallet, coins and dollars @ column worth → $817.56
In your wallet, coins and dollars @ phone worth → $817.56
In ~ @ asked btc → +2.53%
In ~ @ asked how → −$28.75 | +$1.97 | +2.53% | −3.07% | +2.00%
In ~ @ asked price → +2.00%
In ~ @ asked should → +2.53%
In ~ @ asked will → −3.07%
Index @ desk market → 50,250 | 3,127.4
Index @ desk whole → 50,250
Isolated · # → 7×
It brings @ glass if → +$129.31 | −$12.62 | +$384.65
It brings @ phone sure → +$129.31 | +$202.39
It brings, fees included @ phone close → +$129.31 | −$52.06 | +$64.65 | −$12.62 | +$254.45 | −$2.64 | +$427.99 | +$18.92 | +$342.67 | −$16.05 | −$0.76
It brings, fees included @ phone trade → +$64.65 | +$254.45 | +$427.99 | +$2.97 | +$0.05
It brought → +$258.51
It cost so far @ glass coin → −$1.61 | −$4.18
It cost so far @ glass exit → −$1.61 | −$4.18
It cost so far @ glass home → −$4.18
It cost so far @ glass margin → −$1.61
It cost so far @ glass markets → −$1.61
It cost so far @ glass trade → −$4.18 | −$1.61
It cost you # each. → 140.10
It is → $14,168.73
It is liquidated at → 46,078 | 218,539 | 167.93 | 167.84
It is yours, kept in trading → 151.20 | −2.95%
It made → +$83.94
It was @ column wide → $10,855.56 | $10,745.63
It was @ column worth → $10,803.71 | $10,855.56 | $10,745.63
It was @ phone worth → $10,803.71
Kept back → $3,628.54 | 25.6%
Kept by: Only you → $817.56
L → 50,250
LINK @ glass home → 14.62 | −3.18% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
LINK @ glass markets → 14.62 | −3.18% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
LINK, # a usual day → 1.1× | 14.62 | +3.81%
LINK, # traded @ phone home → $270K | 14.62 | −3.18%
LINK, # traded @ phone markets → $270K | 14.62 | −3.18% | +6.41% | +3.81%
LTC @ glass home → 81.40 | +1.62% | 0.6 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
LTC @ glass markets → 81.40 | +1.62% | 0.6 | +6.4% | +3.8% | −29% | 2.8% | 100 | 2025
LTC, # a usual day → 0.6× | 81.40 | +3.80%
LTC, # traded @ phone home → $95.0K | 81.40 | +1.62%
LTC, # traded @ phone markets → $95.0K | 81.40 | +1.62% | +6.38% | +3.80%
Leave the added # without a stop loss → 0.0297
Leaves → $120.00 | $250.00
Leverage → 4 | 8 | 5
Limit @ desk a → 3,127.5
Limit @ desk sure → 3,200.0 | 8×
Limit @ desk ticket → 151.31 | −$52.06
Limit orders → 3 | 4×
Liq. → 61.5%
Liq. # @ desk a → 46,078 | 46,079
Liq. # @ desk ticket → 167.97 | 169.03 | 169.02 | 168.98 | 167.99
Liq. # @ desk whole → 19,344 | 10,822
Liquidation @ desk holding → 167.86 | 465.25
Liquidation @ desk sure → 19,344 | 167.86 | 133.48 | 20,321 | 14,797 | 169.98
Liquidation @ desk ticket → 167.86 | −$432.92
Liquidation @ desk whole → 19,344 | −$280.59
Liquidation @ glass coin → 167.86 | 19,344
Liquidation @ glass done → 167.86
Liquidation @ glass exit → 167.86 | 19,344
Liquidation @ glass home → 19,344
Liquidation @ glass margin → 167.86
Liquidation @ glass markets → 167.86
Liquidation @ glass sure → 167.86 133.48 | 19,344 14,797 | 20,321 | 167.86 | 169.98
Liquidation @ glass trade → 19,344 | 167.86
Liquidation @ phone coin → 19,344
Liquidation @ phone home → 19,344
Liquidation @ phone margin → 167.86
Liquidation @ phone sure → 167.86 133.48 | 19,344 14,797 | 20,321
Liquidation @ phone trade → 8,841 | 19,344
Liquidation of all of it → 168.76 | 169.07 | 169.05 | 167.84
Liquidation then → 167.86 | 169.98 | 167.43 | 167.15 | 167.80
Liquidation then # away → 12.3% | 15% | 20% | 30% | 50% | 10.7% | 10.5%
Liquidation, from entry @ phone coin → 167.86 | −$432.92 | 10.9%
Liquidation, from entry @ phone home → 167.86 | −$432.92 | 10.9%
Litecoin # → +1.62%
Litecoin @ glass alert → +1.62%
Litecoin @ glass coin → +1.62%
Litecoin @ glass done → +1.62%
Litecoin @ glass exit → +1.62%
Litecoin @ glass home → +1.62% | 0.6× | +1.6%
Litecoin @ glass if → +1.62% | 0.6×
Litecoin @ glass margin → +1.62%
Litecoin @ glass markets → +1.6% | +1.62%
Litecoin @ glass order → +1.62%
Litecoin @ glass own → +1.62% | 0.6×
Litecoin @ glass share → +1.62%
Litecoin @ glass sure → +1.62%
Litecoin @ glass swap → +1.62%
Litecoin @ glass taken → +1.62%
Litecoin @ glass trade → +1.62%
Litecoin @ phone coin → 81.40 | +1.62%
Litecoin @ phone home → 81.40 | +1.62%
Long # → $1,000
Long @ glass activity → 1
Long @ glass coin → 1.4
Long @ glass home → 5 | $8,543 | 47,100 | 55,500 | +$263.50 | +15.9% | 1.4
Long @ glass if → 5× | $8,543 | 47,100 | 55,500 | $4,271 | +$129.32
Long @ glass own → 5 | $8,543 | 47,100 | 55,500 | +$263.50 | +15.9%
Long @ phone coin → 1.4 | +$83.94 | 5 | +$263.50 | +15.9% | 47,100 | 55,500
Long @ phone home → $8,543 | 47,100 | 55,500 | +$263.50 | +15.9% | 5 | 1.4 | +$83.94
Long @ phone line → 1.4
Long @ phone own → $8,543 | 47,100 | 55,500 | +$263.50 | +15.9%
Long BTC → $1,492.45
Long ETH → $696.49
Long ETH with # orders → $899.86
Longs pay shorts → +0.0017% | 1
Loss @ desk a → 10% | 25% | 50%
Loss @ desk ticket → 10% | 25% | 50%
Loss @ phone trade → 25% | 50% | 75% | 0.5% | 1% | 2% | $61.72 | $123.45 | $246.91
Risk amount → 0.5% | 1% | 2% | 3%
Low @ desk book → 149.90 | 3,021.9
Low @ desk whole → 48,620
Now #. → 55.23
Made you in #h → +$1.97
Margin → $513.72 | $7,524.83
Margin + fee @ desk a → $488.76 | $0.27 | $497.25 | $0.28 | $499.78 | $0.13
Margin + fee @ desk ticket → $71.09 | $0.28 | $70.65 | $6,730.28 | $25.98 | $6,033.97 | $23.29 | $4,037.22 | $15.59 | $80.56 | $0.32
Margin + fee @ desk whole → $99.50 | $0.28
Margin used @ desk account → 18.0%
Margin used @ desk whole → 18.0% | $2,222.22
Margin · fee on fill → $71.34 | $0.13
Mark @ desk a → +5% | 3,127.4
Mark @ desk market → 50,250 | 3,127.4
Mark @ desk ticket → +5% | 151.30 | −$51.83
Mark @ desk whole → 50,250 | +5% | +$254.62
Market → 4×
Max to add → $7,011.11
Median move → +6.4% | +3.8%
Mon # → −$64.53
Monday ~ @ asked what → −$63.93
Monday ~ @ glass activity → −$64.53
Monday ~ @ glass home → −$64.53
Monday ~ @ phone activity → −$64.53
Monday ~ @ phone home → −$64.53
Monday ~, #, # of # won @ glass activity → −$64.53 0 1
Monday ~, #, # of # won @ glass home → −$64.53 0 1
Deposit arrives → +$60.50
Month @ glass alert → +3.8%
Month @ glass coin → +3.8%
Month @ glass done → +3.8%
Month @ glass exit → +3.8%
Month @ glass home → +3.8%
Month @ glass margin → +3.8%
Month @ glass markets → +3.8%
Month @ glass order → +3.8%
Month @ glass share → +3.8%
Month @ glass sure → +3.8%
Month @ glass swap → +3.8%
Month @ glass taken → +3.8%
Month @ glass trade → +3.8%
Month @ phone coin → +3.8%
Month @ phone home → 6 | +3.8%
Month @ phone markets → 6 | 8
Move it from your wallet to trading → $717.17
Moves the liquidation of your BTC long to → 48,675
Take profit @ phone pro → −99.9% | −98.1% | −100.0%
Take profit, a price: # @ phone pro → 1.2
To @ phone pro → +3.0%
To, a price: # @ phone pro → 3221.2
Up to # @ phone pro → 25× | 3,127.4 | +2.00%
Worst price → 49,747 | 152.82 | 3,143.1 | 50,502 | 50,502 0.5% | 152.82 1% | 49,747 1% | 3,143.1 0.5%
No response, so it isn’t confirmed whether this was saved. @ glass alert → 8.7%
No response, so it isn’t confirmed whether this was saved. @ glass coin → 3,400.0 | 8.7%
No response, so it isn’t confirmed whether this was saved. @ glass home → 3,400.0 | 8.7%
No response, so it isn’t confirmed whether this was saved. @ phone coin → 3,400.0 | 8.7%
No take profit @ glass home → −$48.30 | −9.9% | −$539.91
No take profit @ glass if → −$48.30 | −9.9% | −$539.91
No take profit @ glass own → −$48.30 | −9.9% | −$539.91
No take profit @ phone home → −$48.30 | −9.9%
No take profit @ phone own → −$48.30 | −9.9%
None shown → 46,000
Not all of it is done → +$258.51
Not known → 1
Nov @ glass activity → 1
Nov @ glass home → 1
Now @ desk a → $7,011.11
Now @ desk ticket → $7,011.11
Now @ desk whole → $7,011.11
Now @ glass stories → 151.30 | 50,250
Now · trade since entry @ desk shared → 3,127.4 | +0.03% | 50,250 | +0.12%
Now · trade since entry @ desk whole → 3,127.4 | +0.03%
O → 50,250
Of everything you have → 6.7% | 0.7%
On its way @ asked how → $60.50
On its way @ glass home → $60.50 | 0.4%
On its way @ glass money → $60.50 | 0.4%
Only you → $817.56
Only you have the key @ glass home → $817.56 | $60.00 | $1.20
Only you have the key @ glass money → $817.56 | $249.00
Only you hold it → $817.56
Unrealized PnL @ desk market → −$184.30
Unrealized PnL @ desk ticket → −$48.30
Unrealized PnL @ desk whole → +$215.20
Open interest @ desk market → $754M | $46.9M
Open interest @ desk whole → $754M
Open on the desk @ glass alert → 48,620 50,990
Open on the desk @ glass coin → 149.90 158.40 | 3,021.9 3,161.2 | 48,620 50,990
Open on the desk @ glass done → 48,620 50,990 | 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass exit → 149.90 158.40 | 48,620 50,990
Open on the desk @ glass home → 48,620 50,990 | 3,021.9 3,161.2 | 143.10 149.90 | 14.40 15.30 | 149.90 158.40
Open on the desk @ glass margin → 149.90 158.40
Open on the desk @ glass markets → 149.90 158.40
Open on the desk @ glass order → 3,021.9 3,161.2
Open on the desk @ glass share → 48,620 50,990
Open on the desk @ glass sure → 48,620 50,990 | 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass swap → 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass taken → 3,021.9 3,161.2
Open on the desk @ glass trade → 3,021.9 3,161.2 | 48,620 50,990 | 149.90 158.40
Open orders → 4
Open since ~, ~ → +$259.32 | −$49.91
Open positions @ glass home → +$215.20
Open positions @ glass if → +$215.20
Open positions @ glass own → +$215.20
Open positions @ phone home → +$215.20
Open positions @ phone own → +$215.20
Order value → $696.49 | $1,280.00 | $1,492.45 | $899.86
Our fee → $0.07 | $0.12 | $0.15 | $0.09
Exit price @ glass deal → 3,190.5 | 47,010
Exit price @ glass line → 3,190.5 | 47,010
Exit price @ glass stories → 3,190.5
Exit price @ phone line → 3,190.5 | 47,010
Position at price → −5%
Positions → 2
Price → 140.00
Price change · # at # estimated # → −5% 47,738, −$308.49
Price change · # at #, estimated # @ desk a → −5% 2,971.0 +$24.44 | −5% 2,971.0 +$24.62 | −5% 2,971.0 −$10.27
Price change · # at #, estimated # @ desk ticket → −5% 143.74 +$122.15
Price now @ asked btc → 50,250
Price now @ asked how → 50,250 | 151.30 | 3,127.4
Price now @ asked price → 3,127.4
Price now @ asked should → 50,250
Price now @ asked will → 151.30
Price now @ glass answer → 50,250 | +2.53% | 151.30 | −3.07% | 3,127.4 | +2.00%
Price now @ glass if → 50,249 | 151.31 | 3,127.5 | 50,251 | 151.21 | 2,973.8
Price of one → 160.00 | 154.22 | 148.18 | 152.71 | 149.69
Price of one, on average → 151.19 | 151.21
Est. fill @ glass sure → 50,249 | 151.31 | 3,127.5 | 50,251 | 2,973.8
Est. fill @ phone close → 50,249 | 151.31
Est. fill @ phone sure → 50,249 | 151.31 | 3,127.5 | 50,251 | 2,973.8
Profit factor @ desk history → 1.27
Profit factor @ glass activity → 1.27
Profit factor @ glass home → 1.27
Profit factor @ phone activity → 1.27
Profit factor @ phone home → 1.27
Put into this trade → 15% | 20% | 30% | 50%
Result → −$146.70
Result @ desk history → +$17.72
Review · Close # → 25%
S @ glass activity → −$48.30 | +$12.62
S @ glass home → −$48.30 | +$12.62
SOL #, ETH # → −3.1% +2.0% | +6.4% +6.4% | +3.8% +3.8%
SOL @ column wide → $945.00
SOL @ desk ticket → 10% | 25% | 50%
SOL @ desk whole → 151.30 | −3.07%
SOL @ glass home → 151.30 | −3.07% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | 100 | +$0.50 | 2025
SOL @ glass markets → 151.30 | −3.07% | 1.1 | +6.4% | +3.8% | −29% | 2.8% | 100 | +$0.50 | 2025
SOL @ glass place → $945.00
SOL @ phone close → 25% | 50% | 75%
SOL @ phone home → 7 | 151.20 | −2.95%
SOL @ phone own → 7
SOL @ phone place → $945.00
SOL @ phone swap → 25% | 50% | 75%
SOL bought # at # ~, ~ → 6.25 140,
SOL funding → −$0.07
SOL has no stop loss. # higher · Liquidation: → 10.9% | −$380.88
SOL has no stop loss. # higher · Liquidation: about # by its price, a → 10.9% −$380.88 −$465.42 3.8%
SOL is nearest, # away → 10.9%
SOL is nearest: its price has to rise # → 10.9%
SOL moved up at least # from the daily open on # of the last # complet → 2.01% 0 89 2.01% 0 89 | 2.02% 0 89 2.02% 0 89
SOL short → −$48.30 | $465.42
SOL short # @ asked my → 7× | −$48.30
SOL short # @ asked open → 7× | −$48.30
SOL short # @ asked which → 7× | −$48.30
SOL short # @ phone exit → 7× | 151.30 | −3.07%
SOL short #, at # @ asked how → 7× $167.86
SOL short #, at # @ asked when → 7× 167.86
SOL short, # → $3,479.90 | 7×
SOL short, # so far · SOL short, # so far → −$48.30 −$48.30
SOL sold → $3,431.60
SOL trades → −$1.61
SOL you own, stop loss → 133.70 | −$109.84 | 11.6%
SOL you own, to its stop loss → −$109.84
SOL ±#, ETH ±# → 2.8% 2.8%
SOL · Amount → −$0.07 | −$1.54
SOL · Entry → 149.20
SOL · Fee → $1.54 | $0.60
SOL · Filled → 4
SOL · Liquidation @ desk whole → 167.86 | 10.9%
SOL · Margin @ desk a → $0.00
SOL · Margin @ desk whole → $513.72
SOL · Mark → 151.30
SOL · Market → 7
SOL · Unrealized PnL / ROE → −$48.30 | −9.9%
SOL · Price → 149.20 | 140.00 | 162.50
SOL · Size @ desk a → 3.28
SOL · Size @ desk history → 23 | 6.25 | 11
SOL · Size @ desk last → 23
SOL · Size @ desk whole → 23
SOL · Stop → 148.27
SOL · Value @ desk a → $496.30
SOL · Value @ desk last → $3,479.90
SOL · Value @ desk whole → $3,479.90
SOL, # a usual day → 1.1× | 151.30 | +3.80%
SOL, # traded @ phone home → $87.4M | 151.30 | −3.07%
SOL, # traded @ phone markets → $87.4M | 151.30 | −3.07% | +6.38% | +3.80%
SOL, BTC → −$0.36
SOL-PERP → 151.30 | −3.07%
SOL-PERP · #h → 50,250
SOLSOL · Amount → −$0.07
Saturday ~ @ phone home → $50,250 | $3,127.4
Select limit ETH #: on → 2911.6
Sell # ETH at # or better. It has no stop loss. → 0.4 3,200
Sell if it falls to → 2% | 3% | 5% | 8% | 12%
Sell if the mark price falls to → 1% | 2% | 3% | 5% | 8%
Sell when it reaches → 5% | 10% | 15% | 25%
Sell when the mark price reaches → 5% | 10% | 15% | 25%
Selling a coin → 0.055% | 0.025%
Sells → 9.59 | 14.79 | 14.38 | 0.28
Sending from trading costs # and takes ~ → $1.00
Set the stop loss of your SOL short at a mark price of # for all of i → 158, 140,
Set the stop and the target → 158.00
Set your leverage in ETH to #, cross margin. Your resting ETH order th @ desk sure → 4× 0.3026 3 2,900 3,050 2,800 | 1 | 3,050.0 | 0.0984
Set your leverage in ETH to #, cross margin. Your resting ETH order th @ glass sure → 4× 0.3026 3 2,900 3,050 2,800
Set your leverage in ETH to #, cross margin. Your resting ETH order th @ phone sure → 4× 0.3026 3 2,900 3,050 2,800
Share → 47,100 | 55,500
Shared with you → 3,127.4 | +2.00%
Short @ glass activity → 0
Short @ glass coin → 0.11
Short @ glass home → 7 | $3,480 | 0.11
Short @ glass if → 7 | $3,480
Short @ glass own → 7 | $3,480
Short @ glass read → −$347.99
Short @ phone coin → 7 | −$48.30 | −9.9% | 0.11 | −$66.22
Short @ phone home → $3,480 | 0.11 | −$66.22 | 7 | −$48.30 | −9.9%
Short @ phone line → 0.11
Short @ phone own → $3,480
Short ETH → $1,280.00
Since then → +$69.40
Size @ desk holding → 0.17 | 23
Size @ glass if → 0.085 | 5.75 | 0.17 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
Size @ glass sure → 0.085 | 46 | 0.2227 | 0.0297 | 0.3026 | 0.4
Size step @ desk a → $486.33 | $499.74 | $499.77
Size step @ desk ticket → $499.26 | $496.30 | $499.32 | $47,231.23
Size step @ desk whole → $497.48
Unrealized PnL @ phone coin → −$48.30 | −9.9% | +$263.50 | +15.9%
Unrealized PnL @ phone home → +$263.50 | +15.9% | −$48.30 | −9.9%
Worst price @ phone pro → 49,998 | 50,502 | 3,111.7 | 50,502 0.5% | 49,998 0.5% | 3,111.7 0.5%
You can use # @ phone pro → $4,896.56 | $7,011.11 | $7,313.18
Your size # ETH, # → 1.0161 $3,177.85 | 0.5% | 1% | 2% | 3%
Solana # → −3.07%
Solana @ asked how → $945.00
Solana @ asked what → −$28.75
Solana @ asked why → −$28.75
Solana @ column room → 6.7%
Solana @ column wide → 6.7% | 6.25 | $945.00 | −2.95%
Solana @ column worth → 6.7%
Solana @ desk answer → −$28.75
Solana @ glass alert → −3.07%
Solana @ glass away → −$28.75 | −3.0%
Solana @ glass coin → −3.07%
Solana @ glass done → −3.07%
Solana @ glass exit → −3.07%
Solana @ glass home → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 151.20 | $945.00 | −2.95% | −3.1%
Solana @ glass if → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 151.20 | $945.00 | −2.95%
Solana @ glass markets → −3.1% | −3.07%
Solana @ glass money → 6.25 | 151.20 | −$28.75 | $945.00 | −2.95%
Solana @ glass order → −3.07%
Solana @ glass own → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 151.20 | $945.00 | −2.95%
Solana @ glass place → 6.25 | $945.00 | −2.95%
Solana @ glass share → −3.07%
Solana @ glass sure → −3.07%
Solana @ glass swap → −3.07%
Solana @ glass taken → −3.07%
Solana @ glass trade → −3.07%
Solana @ glass worth → $945.00 | 6.7%
Solana @ phone coin → 151.30 | −3.07%
Solana @ phone home → −$28.75 | −3.0% | 151.30 | −3.07% | 6.7%
Solana @ phone markets → 151.30 | −3.07% | +6.38% | −3.1% | +3.80%
Solana @ phone money → 6.7%
Solana @ phone own → −$28.75 | −3.0%
Solana @ phone place → 6.25 | $945.00 | −2.95%
Solana @ phone worth → 6.7%
Solana is down # in ~ → 3.07%
Solana is down # in ~. The reason isn’t known here → 3.07%
Solana never rose # or more from the daily open in the last ~. @ phone trade → 2.6%
Solana short # → 7× | 151.30 | −3.07%
Solana, future → 151.30 | −3.07%
Spread # @ desk book → 0.02 | 151.29 | 40.00 | 151.28 | 80.00 | 120.00 | 151.27 | 240.00 | 151.26 | 160.00 | 400.00 | 0.2 | 3,127.3 | 40.0000 | 40.000 | 3,127.2 | 80.0000 | 120.000 | 3,127.1 | 120.0000 | 240.000 | 3,127.0 | 160.0000 | 400.000
Spread # @ desk whole → 50,249 | 40.00000 | 40.000 | 50,248 | 80.00000 | 120.000 | 50,247 | 120.00000 | 240.000 | 50,246 | 160.00000 | 400.000
Spread # · Slippage # · Both fees # @ desk a → $0.03 $0.00 $0.53 | $0.03 $0.00 $0.55
Spread # · Slippage # · Both fees # @ desk ticket → $0.07 $0.00 $0.55 | $5.60 $9.79 $46.59 | $3.75 $4.77 $31.18 | $0.07 $0.00 $0.62
Spread # · Slippage # · Both fees # @ desk whole → $0.02 $0.00 $0.55
Spread @ desk book → 0.02 | 0.2
Spread @ desk whole → 2
Still open, at the price of now → +$263.50 | −$48.30
Still open, counts on the day it ends @ glass activity → +$215.20
Still open, counts on the day it ends @ glass home → +$215.20 | 2 | +$12.62
Stop → 47,100
Stop #. Arrows move it, Enter reviews. → 47,100
SL / TP → 3,025.0 | 3,420.0
Stop here → −$314.57 | −$252.04
Stop · Active → 0.17
Sunday ~ @ asked what → −$2.29
Sunday ~ @ glass activity → −$2.29
Sunday ~ @ glass home → −$2.29
Sunday ~ @ phone activity → −$2.29
Sunday ~ @ phone home → −$2.29
Sunday ~, #, no closed trades → −$2.29
TEST words # → 2,900 | 2,975 | 3,050
Take half → +$277.30 | +$219.62
Take out of this trade: # → 16.59 | 1.2
Take profit → +$551.95 | +$438.34
Take the stop loss at # off your BTC long. Your position then has no a → 47,100
Take profit # → 3,400.0 | +$59.88
Take profit # · est. → 3,400.0 | +$59.88
Take profit # · from now → 55,500 | +$443.65 | 140.00 | +$258.12
Take profit #. Arrows move it, Enter reviews. → 55,500
Take profit @ desk a → 3,002.3
Take profit @ desk whole → 55,500 | +$1,146.63
Take profit @ glass coin → 55,500 | +$887.31
Take profit @ glass home → 55,500 | +$887.31
Take profit @ glass markets → 55,500 | +$887.31
Take profit @ glass share → 55,500
Take profit @ glass sure → +$443.65 | +$59.88 | +$887.31
Take profit @ glass trade → +$665.48
Take profit @ phone coin → +$887.31
Take profit @ phone home → +$887.31
Take profit @ phone share → 55,500
Take profit @ phone trade → 3% | 5% | 8% | 12% | −1% | −2% | −3% | −5% | +1% | +2% | +3% | +5%
Take profit at # → 3,400.0 | +$59.88
Take profit at # estimated from now @ glass if → 55,500, | +$443.65 | +$887.31
Take profit at # estimated from now @ phone sure → 55,500, | +$443.65 | +$887.31
Take profit at #, estimated from now → 140.00 | +$258.12
Take profit price: # → 55,500 | 1.2
Take profit set at # → 55,500
Take profit · Active → 0.17
Take profit, from now → 55,500 | +$887.31 | 10.4%
Take profit, not set yet → +$258.12
Price alert → 3,400.0 | 8.7%
Alert · ETH → 3,400.0 | 8.7%
That is # away. → 10.9%
That is worth less than the smallest order, #. Close all of it at the  → $10
Liquidation price → 167.86
Held back by the exchange → $3,628.54
Liquidation price after: → 169.98 | 167.43 | 167.15
Minimum margin @ glass margin → $497.13
Minimum margin @ phone margin → $497.13 | $16.59
The last ~, side by side → −2%
The price has to go → 6.9%
The price since then → −$48.30 | +$263.50
The smallest order here is # SOL, worth at least #. @ glass swap → 0.063 $10
The smallest order here is # SOL, worth at least #. @ phone swap → 0.067 $10
The smallest sale is # SOL now, about #. → 0.067 $10.13
The stop would fire at once: the price is # now. → 151.3
The week → 30
The week from ~ was your worst week, # → −$2.29
The whole trade @ glass activity → +$83.94 | −$66.22
The whole trade @ glass stories → +$83.94
The whole trade at its stop losses → −$383.22
Their stop loss, # → −3.2% | 3,025.0
Their take profit, # → +9.4% | 3,420.0
Shared entry → 3,126.5 | 0.0%
Close PnL after fee @ glass activity → +$85.91 | −$63.93
Close PnL after fee @ glass line → +$85.91 | −$63.93
Close PnL after fee @ glass stories → +$85.91
Close PnL after fee @ phone line → +$85.91 | −$63.93
This closes your long → 50,250 | +2.53%
Time @ desk book → 151.30 | 0.37 | 3,127.4 | 0.3700
Time @ desk whole → 50,250 | 0.37000
To liquidation from there → 62.8% | 4.9% | 29.1%
Today @ glass activity → −$2.90
Today @ glass home → −$2.90
Today @ phone activity → −$2.90 | −$0.36
Today @ phone home → −$2.90
Today, #, no closed trades → −$2.90
Together → −$253.49 | −$372.51
Total @ desk book → 151.31 | 30.00 | 151.32 | 60.00 | 90.00 | 151.33 | 180.00 | 151.34 | 120.00 | 300.00 | 151.30 | 3,127.5 | 30.0000 | 30.000 | 3,127.6 | 60.0000 | 90.000 | 3,127.7 | 90.0000 | 180.000 | 3,127.8 | 120.0000 | 300.000 | 3,127.4
Total @ desk whole → 50,251 | 30.00000 | 30.000 | 50,252 | 60.00000 | 90.000 | 50,253 | 90.00000 | 180.000 | 50,254 | 120.00000 | 300.000 | 50,250
#h volume @ phone coin → $87.4M | $455M | $913M
#h volume @ phone home → $913M | $87.4M | $455M
#h volume @ glass alert → $913M
#h volume @ glass coin → $87M | $455M | $913M
#h volume @ glass done → $913M | $87M | $455M
#h volume @ glass exit → $87M | $913M
#h volume @ glass home → $913M | $455M | $190K | $270K | $87M
#h volume @ glass margin → $87M
#h volume @ glass markets → $87M
#h volume @ glass order → $455M
#h volume @ glass share → $913M
#h volume @ glass sure → $913M | $87M | $455M
#h volume @ glass swap → $87M | $455M
#h volume @ glass taken → $455M
#h volume @ glass trade → $455M | $913M | $87M
Traded in ~ → $48,000.00
Trades @ glass home → $2,173.92 | 15.3%
Trades @ glass money → $2,173.92 | 15.3%
Trades and fees, ~ to today → +$10.33
Trades closed @ glass activity → +$26.32
Trades closed @ glass home → +$26.32
Trades in steps of # BTC. Size rounds down. → 0.00001
Trades in steps of # ETH. Size rounds down. → 0.0001
Trades in steps of # SOL. Size rounds down. → 0.01
Trading @ asked how → $13,290.67
Trading @ asked my → $13,290.67
Trading @ desk account → $13,290.67 | +$71.52
Trading @ desk answer → −$14.47 | −$12.18
Trading @ desk whole → $13,290.67 | +$71.52
Trading @ glass add → $13,290.67
Trading @ glass home → $13,290.67
Trading @ glass money → $13,290.67
Trading @ glass people → $13,290.67
Trading @ glass read → −$12.18
Trading @ glass send → $13,290.67
Trading @ glass shift → $13,290.67
Trading account @ desk whole → $13,290.67
Equity @ phone sure → $12,345.67 | $12,343.24 | $12,338.66 | $12,341.38 | $12,345.26 | $12,344.82
Reverse SOL → $6,960.26
Trading to your wallet costs # and takes ~ → $1.00
Trading, can leave now → $6,543.21
Trading: # → $13,290.67
Try #k, # or =#/# · Drag to adjust @ desk a → 2 0.5% 1000 3 | 3064.9 | 3189.9 | 3190.1 | 3002.3
Try #k, # or =#/# · Drag to adjust @ desk ticket → 2 0.5% 1000 3 | 154.33 | 148.27 | 154.34 | 47232.73 | 145.25 | 279.91 | 1.2
Try #k, # or =#/# · Drag to adjust @ desk whole → 2 0.5% 1000 3
Try BTC long at # → 1×
Try ETH long at # → 1×
Try SOL long at # → 1×
Try exit · net → +5% | 3,283.8 | +$23.75 | +2.5% | 3,205.6 | +$11.60
Tue # → +$80.05
Tuesday ~ @ asked what → −$3.89
Tuesday ~ was your best day, # → +$80.05
Turn your SOL short of # into a long of the same size. Close all of yo → 23 23 152.82 $52.06 23 152.06 7×
UNI @ glass home → 6.125 | −2.93% | 1.0 | +6.3% | +3.8% | −29% | 2.8% | 100 | 2025
UNI @ glass markets → 6.125 | −2.93% | 1.0 | +6.3% | +3.8% | −29% | 2.8% | 100 | 2025
UNI, # a usual day → 1.0× | 6.125 | +3.80%
UNI, # traded @ phone home → $120K | 6.125 | −2.93%
UNI, # traded @ phone markets → $120K | 6.125 | −2.93% | +6.34% | +3.80%
USDC @ desk a → 10% | 25% | 50%
USDC @ desk holding → $2 | $10 | $50 | 25%
USDC @ desk ticket → 10% | 25% | 50%
USDC @ desk whole → 10% | 25% | 50%
USDC deposited @ column room → +$2,814.40
USDC deposited @ column wide → +$2,814.40
USDC deposited @ glass activity → +$2,814.40
USDC deposited @ glass home → +$2,814.40
USDC deposited @ glass lines → +$2,814.40
USDC deposited @ phone activity → +$2,814.40
USDC deposited @ phone home → +$2,814.40 | $14,169 | +0.52%
USDC withdrawn @ column room → $60.50
USDC withdrawn @ column wide → $60.50
USDC withdrawn @ glass away → −$61.50
USDC withdrawn @ glass lines → +$60.50
USDC · Amount → −$61.50 | +$2,814.40
Under its highest price → −29%
Uniswap # → −2.93%
Uniswap @ glass home → −2.93% | 1.0× | −2.9%
Uniswap @ glass if → −2.93% | 1.0×
Uniswap @ glass markets → −2.9% | −2.93%
Uniswap @ glass own → −2.93% | 1.0×
Until now # → 55,500 | 5% | 10% | 15% | 25% | 50% | 47,100 | 1% | 2% | 3% | 8% | 133.70 | 12%
Until now #, # away. → 167.86 10.9%
Median daily move → 2.8%
Valid for → 25 | 18 | 20 | 19
Vol → 12.00
Loading chart → 81.40 | 2.115 | 21.35 | 14.62 | 148.70 | 6.125
Waits # → 47,000
Waits for its price → 3,127.4 | +2.00%
Wed # → −$2.90
Wednesday ~ @ asked what → −$0.29
Week → +6.4%
What # could do @ glass exit → $3,480 | $8,543 | $945
What # could do @ glass swap → $100
What # could do @ glass trade → $500 | $100 | $1.20 | $60
What a long of # pays, or gets, for one day → $1,000
What came out @ glass deal → +$83.94 | −$66.22
What fits · → $7,011.11 | $500.00 | 1
What happened, newest first @ column room → +$10.33 | +$11.85 | −$1.00 | −$0.52
What happened, newest first @ column wide → +$11.85 | −$1.00 | −$0.52
What is left, at its stop # from now → 47,100, | −$269.96 | −$404.93
What it changed in all you have → −$1.00 | +$2,814.40
Your balance at the first hour of December is unknown, so it begins w → 1.2
When BTC closes the hour below # close half of BTC → 46,500,
When Bitcoin reaches → −10% | −5% | −2% | +2% | +5% | +10%
When it reaches → −10% | −5% | −2% | +2% | +5% | +10%
Whole position → −$383.22
Whole trade, stopped → −$383.22
Win rate → 50.0% | 1
Win rate, # of # @ phone activity → 50.0%
Win rate, # of # @ phone home → 50.0%
With this order @ desk a → −5% | +$24.44 | +$24.62 | −$10.27
With this order @ desk whole → −$308.49 | −5%
With this trade: BTC # lower: → 6.3% | −$571.35
Withdrawable → $6,543.21
Withdrawals → −$1.00
Withdrawing to your wallet → $1.00
Without a stop loss you can lose about # if it rises #. An auto-clos → $465.42 10.9%
Worst → −$66.22
Worst day, to its low → −3.7%
Worst price @ desk a → 3,143.1 | 3,111.7 | 0.5% | 3,143.1 0.5% | 3,111.7 0.5%
Worst price @ desk ticket → 150.54 | 152.06 | 0.5%
Worst price @ desk whole → 50,502 | 0.5% | 50,502 0.5%
Worst price · Est. fee → 49,747 | $2.35 | 152.82 | $3.84 | 3,143.1 | $0.39 | 50,502 | $0.83 | 3,143.1 0.5% | 50,502 0.5% | 49,747 1% | 152.82 1%
Worth @ glass activity → $4,466.70 | $5,171.10
Worth @ glass done → $4,271.25
Worth @ glass if → $4,271.17 | $870.03 | $8,670.00 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86
Worth @ glass line → $4,466.70 | $875.00 | $5,171.10
Worth @ glass stories → $4,466.70
Worth @ glass sure → $4,271.17 | $12,022.46
Worth @ phone close → $4,271.17 | $3,480.13 | $2,135.58 | $870.03 | $8,542.33 | $181.57 | $8,713.35 | $3,410.21 | $8,628.01 | $3,445.17 | $179.75
Worth @ phone line → $4,466.70 | $5,171.10
Order value @ phone sure → $4,271.17 | $12,022.46 | $6,960.26 | $696.49 | $1,492.45 | $899.86 | $1,280.00
Worth: # → 1.2
XRP @ glass home → +2.67% | 2.115
XRP @ glass if → +2.67%
XRP @ glass markets → 2.115 | +2.67%
XRP @ glass own → +2.67%
XRP, # traded → $410K | 2.115 | +2.67%
Year @ glass place → $13,290.67 | +$71.52
Year @ glass worth → $14,168.73 | +$498.77 | +$73.49 | +$550.62 | +$608.70
Year @ phone home → −20%
Year @ phone own → −20%
Yesterday @ glass activity → +$80.05
Yesterday @ glass home → +$80.05
Yesterday @ phone activity → +$80.05 | −$0.16
Yesterday @ phone home → +$80.05
Yesterday, #, # of # won → +$80.05 1 1
You add to your short → 151.30 | −3.07%
You added → +$2,814.40
You are up # in ~ → $73.49
You can spend → $717.17
You can spend # → $717.17
You can use # @ glass swap → $7,011.11 | $25 | $100 | $500 | $1,000 | $5,000
You can use # @ glass trade → $4,896.56 | $100 | $500 | $1,000 | $5,000 | $7,011.11 | $7,313.18
You can use # @ phone swap → $7,011.11
You can use # @ phone trade → $4,896.56 | $7,011.11
You can use # in trading → $7,011.11
You earn when it rises → 3,127.4 | +2.00%
You get @ glass swap → $479.88 | $249.85
You get @ phone swap → $479.88 | $249.86 | $999.75 | $963.63 | $954.20 | $9,160.31 | $183.21
You get about @ glass exit → $874.52 | $1,062.23 | $835.17 | $925.62
You get about @ glass swap → $302.21 | $236.02
You get about @ phone swap → $302.21 | $236.03 | $944.42
You get about, after fees → $874.52 | $1,062.23 | $925.62 | $992.00
Minimum received → $300.71 | $479.88 | $234.85 | $249.85 | $939.73 | $999.75 | $963.63 | $954.19 | $9,160.30 | $183.20
You get dollars in trading → 151.20 | −2.95%
You got → $62.51
Your entry → 48,700
You have # → $14,168.73
You have # ETH → 0
You have # SOL → 6.25
Available to sell: # SOL. → 6.25
You have # in dollars → $13,123.34
You have now → $14,168.73
You made # since ~ → $608.70
You own # ETH, worth # → 0.0321 $100.39
You own # SOL, worth # → 6.25 $945.00
You own @ asked will → $945.00
You own @ glass answer → 6.25 | $945.00 | 0.0321 | $100.39
You paid # in fees in ~ → $15.47
You paid # in fees this week. → $13.18
You paid in ~ → −$15.47
You pay → 25% | 50% | 75%
You pay #. The sender pays the network fee → $0
You pay at most → $99.99 | $1,752.71 | $7,010.98 | $7,010.99 | $7,011.04 | $59.88
You pay: # → 1.2
You sell → 25% | 50% | 75%
You sell: # → 0.01 | 1.2
You would have → $14,166.30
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
Your SOL short has no stop loss. A # rise costs about #. → 5% $174
Your SOL trades lost # in all → $49.91
Your stop loss until now @ phone exit → 47,100 | 133.70
Your stop loss until now @ phone home → 47,100
Your best trade this month: ETH long, # → +$83.94
Your best trade: ETH long, # → +$83.94
Your coins @ asked what → +$78.03 | −$104.54 | −$209.76 | −$134.47
Your coins @ column wide → +$69.10 | +$78.03
Your coins @ column worth → +$74.95 | +$69.10 | +$78.03
Your coins @ glass home → +$76.02
Your coins @ glass if → −$105 | +$125
Your coins @ glass money → +$76.02
Your coins @ glass read → −$104.54
Your coins @ glass worth → +$69.10 | −$26.78 | +$74.95 | +$78.03
Your coins @ phone worth → +$74.95
Your last trade: ETH long, # → +$83.94
Your long # → 5× | +$427.13
Your long #, ends at its stop → 5× | −$535.50
Your long #, worth # → 5× $8,543 | +$263.50
Your long gets smaller → 50,250 | +2.53%
Your long, still open → +$263.50
Your open trades → +$520.34
Your order filled → $469.13
Your other coins have no stop loss, worth → $100.39
Your price → 51,000 | 3,200.0
Your short # → 7× | +$489.90 | +$695.98
Your short #, closed by force → 7× | −$380.88
Your short #, worth # → 7× $3,480 | −$48.30
Your short #, ~ → 7×
Your short, still open → −$48.30
Your stop at # comes first and closes it. → 47,100
Your stop at # sells your SOL on the way. → 133.70
Your stop closes it on the way, at #. → 47,100
Take profit now → 55,500
Your trades @ asked what → −$267.97 | +$527.77 | −$135.35
Your trades @ column wide → +$445.66 | +$546.66
Your trades @ column worth → +$491.66 | +$445.66 | +$546.66
Your trades @ glass home → +$491.66
Your trades @ glass if → −$268 | +$512
Your trades @ glass money → +$491.66
Your trades @ glass read → −$267.97
Your trades @ glass worth → +$445.66 | +$107.06 | +$491.66 | +$546.66
Your trades @ phone worth → +$491.66
Your trades and fees since ~ → +$10.33 | 1
Your trades and other fees → +$100.27
Your trades are worth # times what lies in trading → 1.0
Your trades lost # on Monday, costs inside → $64.53
Your trades made # in the last ~, costs inside → $12.62
Your trades made # last month, costs inside → $0.00
Your trades made # on Friday, costs inside → $0.00
Your trades made # this month, costs inside → $10.33
Your trades made # this week, costs inside → $12.62
Your trades made # this year, costs inside → $10.33
Your trades made # yesterday, costs inside → $80.05
Your trading account, in ~ → +$71.52
Your wallet @ asked how → $817.56
Your wallet @ asked my → $817.56
Your wallet @ glass add → $817.56
Your wallet @ glass home → $817.56 | 5.8%
Your wallet @ glass money → $817.56 | 5.8%
Your wallet @ glass people → $817.56
Your wallet @ glass send → $817.56
Your wallet @ glass shift → $817.56
Your wallet, can leave now → $817.55
Your wallet: # → $817.56
Your worst trade: BTC short, # → −$66.22
a day @ glass coin → +$0.50 | −$0.41
a day @ glass home → −$0.41
a day @ glass markets → +$0.50
a day ago → +2%
all # BTC → 0.17
all # SOL → 23
all fees inside → +$80.05 | −$64.53
all of it, at # → 47,100 | 55,500
all prices → +20%
at # @ asked my → 140.00
at # @ asked open → 2,911.6
at # @ asked what → 45,225 | 181.56 | 47,000 | 6,254.8 | 52,763 | 130.00 | 2,900.0 | 121.04 | 20,100
at # @ desk whole → 47,100 | 55,500 | 2,911.6
at # @ glass sure → 3,400.0
at @ column room → 3,127.3
at @ desk holding → 47,100 | 55,500 | 48,700 | 149.20
at @ desk market → 47,900
at @ glass activity → 140 | $875.00
at @ glass home → 140 | $875.00
at @ glass trade → 3% | 5% | 8% | 12% | 10% | 20%
at least @ desk a → 2.0%
at least @ desk market → 3.1%
at least @ desk ticket → 2.0%
at least @ desk whole → 6.3%
at one stop loss, one stays open → +$887.31
at the end → $14,168.73 | $10,802.64
at worst, if it rises # @ glass done → 10.9% | $465.42
at worst, if it rises # @ phone done → 10.9% | −$465.42
long @ phone pro → 0.17
stop loss @ phone coin → 61.5%
stop loss @ phone home → 61.5%
stop loss @ phone trade → 157.00 | 3,057.8 | 2,996.7
behind your trades → $3,628.54
bought at → 140.00 | +$69.40
by its price, at worst → −$465.42
can leave now → $6,543
close it → $1,708.50 | $465.42
coins in trading → $2,173.92
cross @ desk holding → 5
cross @ phone trade → 1× | 2× | 3× | 5× | 10× | 20×
ending not known @ glass activity → +$83.94 | −$66.22
ending not known @ glass home → +$83.94 | −$66.22
estimated, at # → 3,010.0 | 2,800.0
estimated, at # for this order → 47,100
fell → 1.46B
fell in ~. Median move @ glass home → +1.8% | $1.46B
fell in ~. Median move @ glass markets → +1.8% | $1.46B | +2.0%
for a loss of about → $39.56 | $61.72 | $61.01 | $60.93 | $59.23 | $59.32 | $1.18 | $1.16
from now, at # @ glass sure → 47,100 | 55,500 | 158.00 | 140.00
from now, at # @ glass trade → 47,100 | 55,500
gained @ phone money → $17.72
held ~ → +$83.94 | −$66.22
in #h @ glass coin → 6.25 | 0.0321
in #h @ glass home → +$498.77 | +3.65% | 0.0321 | $60.00 | $13,290.67 | $1.20
in #h @ glass markets → 6.25
in #h @ glass money → $250.00 | $13,290.67
in #h @ glass own → +$550.62 | +4.04% | +$498.77 | +3.65% | +$608.70 | +4.49%
in #h @ phone coin → 149.90 | 158.40 | 3,021.9 | 3,161.2 | 48,620 | 50,990
in #h @ phone home → +$499 | 48,620 | 50,990 | 149.90 | 158.40 | +$609 | 3,021.9 | 3,161.2
in #h @ phone own → +$551 | +$499 | +$609
in at # @ asked my → 149.20
in trading → $817.56
in wallet → $945.00
in your wallet → 0.02
isolated @ desk holding → 7
isolated @ phone trade → 1× | 2× | 3× | 5× | 7× | 10× | 20×
less → $0.01
long @ column wide → 5 | +$263.50 | +15.9% | 19,344 | 61.5% | 47,100 | −$539.91 | 6.3% | 55,500 | +$887.31 | 10.4% | +$83.94
long @ desk market → 0.17 | 5 | +$263.50
long @ desk whole → 0.17 | 5 | +$263.50
long @ glass coin → 5
long @ glass exit → 5
long @ glass home → 5
long @ glass place → +$83.94
long @ glass read → +$83.94
long @ glass trade → 5
long @ glass trades → 5 | +$263.50 | +15.9% | 47,100 | −$539.91 | 6.3% | 55,500 | +$887.31 | 10.4% | 19,344 | 61.5%
long @ phone coin → 5
long @ phone home → 5
long @ phone place → +$83.94
long btc # stop # target # → $500 1% 2%
network fee → $1.00 | $60.50
no closed trades @ glass activity → 14 | −$64.53
no closed trades @ glass home → 14 | −$64.53 | 15 | +$80.05 | 16 | −$2.90
now → $14,168.73
of @ desk a → 89
of @ desk market → 89
of @ desk sure → 0.1997
of @ desk ticket → 26.3 | 89 | 335.19 | 302.91 | 210.32 | 26.74
of @ desk whole → 89
of @ glass activity → 1 | +$83.94 | −$66.22 | 2 | +$17.72
of @ glass home → 1 | +$83.94 | −$66.22
on → 0
on its way @ glass home → $60.50
on its way @ glass money → $1.00
one line → −$2.29
only you hold it → $817.56
open trades, fees @ glass activity → −$7.39
open trades, fees @ glass home → −$7.39
perpetual @ glass alert → 50,250 | +2.53%
perpetual @ glass coin → 151.30 | −3.07% | 3,127.4 | +2.00% | 50,250 | +2.53%
perpetual @ glass done → 50,250 | +2.53% | 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass exit → 151.30 | −3.07% | 50,250 | +2.53%
perpetual @ glass home → 50,250 | +2.53% | 3,127.4 | +2.00% | 151.30 | −3.07%
perpetual @ glass margin → 151.30 | −3.07%
perpetual @ glass markets → 151.30 | −3.07%
perpetual @ glass order → 3,127.4 | +2.00%
perpetual @ glass share → 50,250 | +2.53%
perpetual @ glass sure → 50,250 | +2.53% | 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass swap → 3,127.4 | +2.00%
perpetual @ glass taken → 3,127.4 | +2.00%
perpetual @ glass trade → 3,127.4 | +2.00% | 50,250 | +2.53% | 151.30 | −3.07%
perpetual @ phone coin → $151 | 30 | −3.07% | $3,127.4 | +2.00% | $50,250 | +2.53%
perpetual @ phone home → $50,250 | +2.53% | $151 | 30 | −3.07% | $3,127.4 | +2.00%
put more in, or take some out → $513.72
rose @ phone home → 3
rose @ phone markets → 3 | 0
rose and @ glass home → 3
rose and @ glass markets → 3 | 1
short @ column wide → 7 | −$48.30 | −9.9% | 167.86 | 10.9% | −$66.22
short @ glass coin → 7
short @ glass exit → 7
short @ glass margin → 7
short @ glass markets → 7
short @ glass place → −$66.22
short @ glass read → −$66.22
short @ glass trade → 7
short @ glass trades → 7 | −$48.30 | −9.9% | 167.86 | 10.9%
short @ phone coin → 7
short @ phone home → 7
short @ phone place → −$66.22
somebody → $1.00
the coin itself → 2.115 | +2.67% | 6.125 | −2.93% | 81.40 | +1.62%
times → −$0.36
to → 157.00 | 3,057.8 | 2,996.7
trades → +$215.20
won → 1
worth @ glass trade → $8,542.50 | $3,410.21
worth @ phone trade → $8,542.50 | $8,713.35
you can lose about # if it rises # → $465.42 10.9%
your wallet → $1.00
~ was your best month, # → +$10.33
~, ~ UTC → $10,802.64
~, ~ to ~, held ~ → +$83.94
~, ~ to ~, ~, held ~ @ glass deal → −$66.22
~, ~ · Net PnL → +$83.94 | −$66.22
· # stop → 2%
· #d @ desk funding → −$0.52
· #d @ desk history → $15.47
▲ Bids → 57%
# at worst entry # @ desk a → −$12.70 3,143.1 | −$13.06 3,111.7
. Loss at worst entry #: → 3,143.1 | −$30.40 | 50,502 | −$102.64
Loss at worst entry # → 3,143.1 | −$30.40 | 50,502 | −$102.64
Stop loss price: # @ glass trade → 3,221.2 | 158.96 | 155.84 | 3221.2 | 3,033.6 | 47,100 | 3,285.6 | 3285.6
It is liquidated at @ glass trade → 46,078 | 218,539 | 167.93 | 167.84 | 167.88 | 46,992
The smallest order here is # SOL, worth at least #. @ glass trade → 0.07 $10
`;
const TRUE_IF = `
 @ desk holding → $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 154.33
 @ glass alert → 52,000
 @ glass exit → 56,000 | 49,500
 @ glass order → 2,911.6
 @ glass send → 0.01
 @ glass swap → 0.01
 @ phone coin → $151.30 | $3,127.4
# BTC @ desk whole → 0.0099
# BTC @ phone pro → 0.01791
# ETH @ desk a → 0.1555
# ETH @ glass trade → 0.159
# ETH @ phone own → 0.0321 | 2,814.7 | $90.35 | −$10.04 | 3,565.2 | $114.44 | +$14.05
# ETH @ phone pro → 0.1639
# ETH @ phone send → 0.01 | 0.0321 | 0.0221
# ETH @ phone sure → 0.2227 | 0.3026
# ETH · # @ phone trade → 0.159 $497.27
# SOL @ desk ticket → 3.3
# SOL @ glass swap → 0.6577039
# SOL @ phone home → 6.25 | $945.00 | −$28.75 | −2.95%
# SOL @ phone own → 6.25 | 136.08 | $850.50 | −$94.50 | 172.37 | $1,077.30 | +$132.30
# SOL @ phone swap → 0.6577039
# SOL at # @ phone home → 23 149.2 | 6.25 140
# SOL · # → 9.59 $1,467.27
# at # @ glass activity → 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450
# away @ glass trade → 3.0% | −$15.47 | 2.6%
# below now @ glass coin → 11.6%
# below the mark price now → 1.5%
# below the price now → 7.4%
# can go @ glass shift → $717.17
# ended, # won @ phone coin → +$83.94
# ended, ~ @ glass coin → +$83.94
# ended, ~ @ glass home → −$66.22
# free → $7,011.11
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10%
# if it only fills at # @ desk a → −$17.45 3,034.3
# if it only fills at # @ desk ticket → −$18.15 155.87
# of # BTC → 0.085 0.17
# opened at # @ desk a → −$10.27 3,127.5
# opened at # @ desk ticket → −$10.59 151.29
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4
# usual @ phone coin → 1.1× | 0.7×
#h high @ desk a → 3,161.2 | +1% | 3,158.7 | +$4.31
#h low @ desk a → 3,021.9
, or press on the chart → 1 | 2 | 3 | 5 | 10 | 25
. From your entry: @ glass sure → −$140.30 | +$573.31 | −$206.01 | +$208.21
A calm day: none of # moves twice as far as usual @ glass markets → 5
AAVE, # traded @ phone markets → $190K | 148.70 | +3.12%
AVAX, # traded @ phone markets → $310K | 21.35 | +2.15%
Aave @ glass home → +3.12% | 1.1×
All it costs, fees included → $0.19 | $0.06 | $0.12
Amount @ glass people → $20 | $50 | $100 | $200 | $500
Arrives @ glass shift → $100.00
Arrives @ phone shift → $100.00
At a price → 3,127.4 | 50,250
At stop loss @ desk ticket → −$13.07
Limit price @ phone swap → +5.8% | +1% | +2% | +3% | +5%
Limit price @ phone close → +5.8% | +1% | +2% | +3% | +5%
Limit price @ phone trade → +1.1%
At stop loss, after fees @ phone pro → −$11.87
Available after @ phone pro → $6,830.60
BTC @ phone pro → 50,254 | 120 | 50,253 | 90 | 50,252 | 60 | 50,251 | 30 | 50,250
ETH @ phone pro → 3,127.8 | 120 | 3,127.7 | 90 | 3,127.6 | 60 | 3,127.5 | 30 | 3,127.4
Est. fee @ phone pro → $0.50 | $0.13
Est. fill @ phone pro → 50,249
How much of the most you can use · # @ phone pro → 3% | 10%
Limit @ phone pro → −2.5% | −0.5% | −1% | −2% | −5%
Margin @ phone pro → $180.01 | $499.90
Order value @ phone pro → $899.96 | $499.90
Spread # @ phone pro → 50,249 | 40 | 50,248 | 80 | 50,247 | 120 | 50,246 | 160 | 1 | 0.2 | 3,127.3 | 3,127.2 | 3,127.1 | 3,127.0 | 0.1
Stop loss @ phone pro → +2.0% | −2.3%
Stop loss covers → 3.3
Stop loss @ glass coin → 133.70 | −$40.44
Stop loss @ phone coin → 133.70 | −$40.44 | 11.6%
Stop loss @ phone trade → +2.6% | −2.0%
Stop loss hit → −$535.50
Stop loss price: # → 3,033.6
Stop loss price: # @ glass trade → 3,033.6
Stop loss, a price: # → 3064.9
Available @ desk holding → $7,011.11
Available after @ desk ticket → $6,939.74
Avalanche @ glass home → +2.15% | 0.8×
BTC @ glass home → 0
BTC funding @ phone activity → −$0.16
BTC, # traded @ phone markets → $913M | 50,250 | +2.53%
Back to now → $13,796 | 22 | −$372.51 | $14,826 | 70 | +$657.97
Best and worst @ phone coin → +$83.94
Bid @ desk a → 3,127.3 | −1% | 3,096.1 | −$5.42
Bitcoin @ glass home → +2.53% | 0.9×
Bitcoin @ phone markets → 50,250 | +2.53%
PnL after fees and funding → +$83.94
Chainlink @ glass home → −3.18% | 1.1×
Change by trade → −$267.97 | +$511.62
Change from now → −$535.50 | +$347.99 | +$892.50 | −$380.88
Change stop at # → 157.00
Coins @ glass if → −$104.54 | +$146.35
Coins @ glass own → −$104.54 | +$146.35
Coins @ phone own → −$104.54 | +$146.35
Day @ glass coin → −3.1% | +2.0%
Day @ glass home → +2.5%
Dollars in trading @ glass if → $12,345.67 | $12,077.70 | $12,857.29
Dollars in trading @ glass own → $12,077.70 | $12,857.29
Dollars in trading @ phone own → $12,077.70 | $12,857.29
Dollars in trading @ phone shift → $12,345.67 | $12,445.67
Dollars in your wallet @ glass home → $717.17
Dollars in your wallet @ glass money → $717.17
Dollars in your wallet @ glass people → $717.17
Dollars in your wallet @ glass shift → $717.17 | $617.17
Dollars in your wallet @ phone shift → $717.17 | $617.17
ETH @ glass home → 1
ETH, # traded @ phone markets → $455M | 3,127.4 | +2.00%
Entry @ phone coin → 149.20 | 1.4%
Esc → −10% $13,796 | +14% $14,827
Est. round trip @ desk a → $0.57
Est. round trip @ desk ticket → $0.62
Estimated gain from now, including the exit fee @ phone exit → +$972.26
Estimated loss from now, including the exit fee @ glass exit → −$156.10 | −$132.13
Estimated loss from now, including the exit fee @ phone exit → −$156.10 | −$132.13
Ethereum @ glass if → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 2,814.7 | −$10.04 | $90.35 | 3,565.2 | +$14.05 | $114.44
Ethereum @ glass own → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 2,814.7 | −$10.04 | $90.35 | 3,565.2 | +$14.05 | $114.44
Ethereum @ phone markets → 3,127.4 | +2.00%
Ethereum never fell # or more from the daily open in the last ~. @ phone trade → 2.0%
Fee @ glass line → $2.01 | $1.54 | $0.60
Fee @ glass sure → $2.35 | $6.62 | $3.84 | $0.39 | $0.83 | $0.23
Fee @ phone line → $2.01
Fee @ phone sure → $2.35 | $6.62 | $3.84 | $0.39 | $0.83 | $0.23
Fees @ glass worth → −$15.47
Fees · Funding @ phone coin → −$1.61
Fills → −$80.46
Free to use @ glass margin → $7,011.11 | $6,961.11 | $7,021.11
Available @ glass sure → $7,011.11 | $7,862.92 | $6,977.02 | $6,711.77
Free to use @ phone margin → $7,011.11 | $6,961.11 | $7,021.11
Free to use after → $7,862.92
From now: → −$70.00 | +$117.50
From the mark price now @ phone exit → +4.4% | +11.4% | −1.5%
From the price now @ phone alert → +3.5%
From the price now @ phone exit → −7.4% | +12.4%
From your entry @ glass exit → 149.20 | −$206.01 | 48,700 | +$1,231.58 | +$127.19
From your entry @ phone exit → −$206.01 | +$1,231.58 | +$127.19
From your entry @ phone sure → −$140.30 | +$573.31 | −$206.01 | +$208.21
Highest ever @ glass coin → 211.82 | 4,378.4
Highest ever @ glass home → 70,350
If every price falls # → 10%
If every price rises # → 14%
If it fires, your SOL makes @ glass exit → −$1.09
If it fires, your SOL makes @ phone exit → −$1.09
Est. PnL at take profit → +$186.63
If the stop loss fires, # → +2.6% | −2.0% | −$10.50
In a day @ glass trade → −$17.22 | +$14.11
In a week @ glass trade → +$1.61 | +$32.60
Entry price # @ glass coin → 149.20
Entry price # @ phone coin → 149.20
Entry price # @ phone home → 48,700 | 149.20
Entry price @ glass coin → 149.20
Entry price @ glass line → 3,127.7 | +2.0%
Entry price @ phone line → 3,127.7
In this trade @ glass margin → $513.72 | $563.72 | $503.72
In this trade @ phone margin → $513.72 | $563.72 | $503.72
It brings, fees included @ phone close → +$129.31 | −$52.06
It cost so far @ glass coin → −$1.61
It was @ column worth → $10,803.71
LINK, # traded @ phone markets → $270K | 14.62 | −3.18%
LTC, # traded @ phone markets → $95.0K | 81.40 | +1.62%
Liq. # @ desk ticket → 167.97
Liquidated → −$380.88
Liquidation @ desk holding → 167.86
Liquidation @ glass coin → 167.86
Liquidation @ glass sure → 167.86 133.48 | 19,344 14,797
Liquidation @ phone sure → 167.86 133.48 | 19,344 14,797
Liquidation of all of it → 168.76
Liquidation then → 167.86 | 169.98 | 167.43
Liquidation then # away → 12.3% | 15% | 20% | 30% | 50% | 10.7%
Litecoin @ glass home → +1.62% | 0.6×
Long @ glass home → 5 | $8,543 | 47,100 | 55,500 | +$263.50 | +15.9%
Long @ glass if → 5 | 47,100 | 55,500 | −$272.00 | +$1,156.00
Long @ glass own → 5 | 47,100 | 55,500 | −$272.00 | +$1,156.00
Long @ phone coin → 1.4 | +$83.94
Long @ phone home → $8,543 | 47,100 | 55,500 | +$263.50 | +15.9%
Long @ phone own → 47,100 | 55,500 | −$272.00 | +$1,156.00
Margin → $513.72
Margin + fee @ desk a → $488.76 | $0.27
Margin + fee @ desk ticket → $71.09 | $0.28
Margin used @ desk whole → 18.0%
Month @ phone home → 6
Month @ phone markets → 6
No take profit @ glass if → +$299.69 | −$429.18
No take profit @ glass own → +$299.69 | −$429.18
No take profit @ phone own → +$299.69 | −$429.18
Only you have the key @ glass home → $817.56
Open → +$347.99
Open on the desk @ glass coin → 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass done → 48,620 50,990
Open on the desk @ glass home → 48,620 50,990 | 3,021.9 3,161.2
Open positions @ glass if → +$27.69 | +$726.82
Open positions @ glass own → +$27.69 | +$726.82
Open positions @ phone own → +$27.69 | +$726.82
Exit price @ glass line → 3,190.5
Exit price @ phone line → 3,190.5
Price change · # at #, estimated # @ desk a → −5% 2,971.0 −$10.27
Price of one → 160.00
Projected account value → $13,796 | 22 | −$372.51 | $14,826 | 70 | +$657.97
SOL @ phone home → 7
SOL moved up at least # from the daily open on # of the last # complet → 2.01% 0 89 2.01% 0 89
SOL · Price → 149.20 | 140.00
SOL · Size @ desk history → 23 | 6.25
SOL, # traded @ phone markets → $87.4M | 151.30 | −3.07%
Sells → 9.59
Short @ glass if → 7 | 136.17 | 167.86
Short @ glass own → 7 | 136.17 | 167.86
Short @ phone coin → 7 | −$48.30 | −9.9%
Short @ phone home → $3,480
Short @ phone own → 136.17 | 167.86
Size @ glass sure → 0.085 | 46 | 0.2227 | 0.0297 | 0.3026
Size step @ desk a → $486.33
Size step @ desk ticket → $499.26
Unrealized PnL @ phone coin → −$48.30 | −9.9%
Solana @ glass home → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 151.20 | $945.00 | −2.95%
Solana @ glass if → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 136.08 | −$94.50 | $850.50 | 172.37 | +$132.30 | $1,077.30
Solana @ glass own → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 136.08 | −$94.50 | $850.50 | 172.37 | +$132.30 | $1,077.30
Solana @ phone markets → 151.30 | −3.07%
Spread # · Slippage # · Both fees # @ desk a → $0.03 $0.00 $0.53
Spread # · Slippage # · Both fees # @ desk ticket → $0.07 $0.00 $0.55
Take profit @ glass sure → +$443.65 | +$59.88
Take profit @ phone trade → 3% | 5% | 8% | 12%
Take profit at # estimated from now @ phone sure → 55,500, | +$443.65
Take profit hit → +$892.50
Liquidation price after: → 169.98 | 167.43
The time, or a move of every price · If everything falls # → 10%
The time, or a move of every price · If everything rises # → 14%
Close PnL after fee @ glass line → +$85.91
Close PnL after fee @ phone line → +$85.91
Today @ phone activity → −$2.90
#h volume @ phone coin → $87.4M | $455M
#h volume @ glass coin → $87M | $455M
#h volume @ glass done → $913M
#h volume @ glass home → $913M | $455M
Trades @ glass if → −$267.97 | +$511.62
Trades @ glass own → −$267.97 | +$511.62
Trades @ phone own → −$267.97 | +$511.62
Try #k, # or =#/# · Drag to adjust @ desk a → 2 0.5% 1000 3 | 3064.9
Try #k, # or =#/# · Drag to adjust @ desk ticket → 2 0.5% 1000 3 | 154.33
UNI, # traded @ phone markets → $120K | 6.125 | −2.93%
Uniswap @ glass home → −2.93% | 1.0×
Valid for → 24 | 23
What # could do @ glass trade → $500
What happened, newest first @ column room → +$10.33
What is left, at its stop # from now → 47,100, | −$269.96
With this order @ desk a → −5% | −$10.27
Worst price @ desk a → 3,143.1 | 0.5% | 3,143.1 0.5%
Worst price @ desk ticket → 150.54 | 0.5%
Worst price @ phone pro → 49,998 | 49,998 0.5%
Worth @ glass line → $4,466.70 | $875.00
Worth @ phone close → $4,271.17 | $3,480.13
Worth @ phone line → $4,466.70
Order value @ phone sure → $4,271.17 | $12,022.46 | $6,960.26 | $696.49 | $1,492.45 | $899.86
XRP @ glass home → +2.67%
Year @ glass worth → $14,168.73 | +$498.77
Yesterday @ phone activity → +$80.05
You can use # @ glass trade → $4,896.56 | $100 | $500 | $1,000 | $5,000 | $7,011.11
You can use # @ phone pro → $4,896.56
You get @ glass swap → $479.88
You get @ phone swap → $479.88
You get about @ glass exit → $874.52 | $1,062.23
You get about @ glass swap → $302.21
You get about @ phone swap → $302.21
You get about, after fees → $874.52 | $1,062.23
Minimum received → $300.71 | $479.88
You pay at most → $99.99
You sell: # → 0.01
Your coins @ column worth → +$74.95
Your coins @ glass worth → +$69.10
Your trades @ column worth → +$491.66
Your trades @ glass worth → +$445.66
buy at # → 2,911.6 | −$80.46
fell in ~. Median move @ glass markets → +1.8% | $1.46B
for a loss of about → $39.56
held ~ → +$83.94
in #h @ glass home → +$498.77 | +3.65%
in #h @ phone coin → 149.90 | 158.40 | 3,021.9 | 3,161.2
in #h @ phone home → +$499
of @ desk ticket → 26.3 | 89
of @ glass activity → 1 | +$83.94 | −$66.22
perpetual @ glass coin → 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass done → 50,250 | +2.53%
perpetual @ phone coin → $151 | 30 | −3.07% | $3,127.4 | +2.00%
rose @ phone markets → 3
rose and @ glass markets → 3
to → 157.00
worth @ glass trade → $8,542.50
worth @ phone trade → $8,542.50
~, ~ · Net PnL → +$83.94
· Worst change # → +$561.46
At stop loss @ desk a → −$10.27
Stop loss @ desk a → 3,064.9 | −$10.27
# at worst entry # @ desk a → −$12.70 3,143.1
`;
const TRUE_THEN = `
 @ desk holding → $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 154.33
 @ glass alert → 52,000
 @ glass exit → 56,000 | 49,500
 @ glass order → 2,911.6
 @ glass send → 0.01
 @ glass swap → 0.01
 @ phone coin → $151.30 | $3,127.4
# BTC @ desk whole → 0.0099
# BTC @ phone pro → 0.01791
# ETH @ desk a → 0.1555
# ETH @ glass trade → 0.159
# ETH @ phone own → 0.0321 | $90 | +11.98%
# ETH @ phone pro → 0.1639
# ETH @ phone send → 0.01 | 0.0321 | 0.0221
# ETH @ phone sure → 0.2227 | 0.3026
# ETH · # @ phone trade → 0.159 $497.27
# SOL @ desk ticket → 3.3
# SOL @ glass swap → 0.6577039
# SOL @ phone home → 6.25 | $945.00 | −$28.75 | −2.95%
# SOL @ phone own → 6.25 | $844 | +11.98%
# SOL @ phone swap → 0.6577039
# SOL at # @ phone home → 23 149.2 | 6.25 140
# SOL · # → 9.59 $1,467.27
# at # @ glass activity → 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450
# away @ glass trade → 3.0% | −$15.47 | 2.6%
# below now @ glass coin → 11.6%
# below the mark price now → 1.5%
# below the price now → 7.4%
# can go @ glass shift → $717.17
# ended, # won @ phone coin → +$83.94
# ended, ~ @ glass coin → +$83.94
# ended, ~ @ glass home → −$66.22
# free → $7,011.11
# from here → 3.5% | −10% | −5% | −2% | +2% | +5% | +10%
# if it only fills at # @ desk a → −$17.45 3,034.3
# if it only fills at # @ desk ticket → −$18.15 155.87
# of # BTC → 0.085 0.17
# opened at # @ desk a → −$10.27 3,127.5
# opened at # @ desk ticket → −$10.59 151.29
# times a usual day’s move → 1.6 | 4.0 | 2.6 | 4.4
# usual @ phone coin → 1.1× | 0.7×
#h high @ desk a → 3,161.2 | +1% | 3,158.7 | +$4.31
#h low @ desk a → 3,021.9
, or press on the chart → 1 | 2 | 3 | 5 | 10 | 25
. From your entry: @ glass sure → −$140.30 | +$573.31 | −$206.01 | +$208.21
A calm day: none of # moves twice as far as usual @ glass markets → 5
AAVE, # traded @ phone markets → $190K | 148.70 | +3.12%
AVAX, # traded @ phone markets → $310K | 21.35 | +2.15%
Aave @ glass home → +3.12% | 1.1×
All it costs, fees included → $0.19 | $0.06 | $0.12
Amount @ glass people → $20 | $50 | $100 | $200 | $500
Arrives @ glass shift → $100.00
Arrives @ phone shift → $100.00
At a price → 3,127.4 | 50,250
At stop loss @ desk ticket → −$13.07
Limit price @ phone swap → +5.8% | +1% | +2% | +3% | +5%
Limit price @ phone close → +5.8% | +1% | +2% | +3% | +5%
Limit price @ phone trade → +1.1%
At stop loss, after fees @ phone pro → −$11.87
Available after @ phone pro → $6,830.60
BTC @ phone pro → 50,254 | 120 | 50,253 | 90 | 50,252 | 60 | 50,251 | 30 | 50,250
ETH @ phone pro → 3,127.8 | 120 | 3,127.7 | 90 | 3,127.6 | 60 | 3,127.5 | 30 | 3,127.4
Est. fee @ phone pro → $0.50 | $0.13
Est. fill @ phone pro → 50,249
How much of the most you can use · # @ phone pro → 3% | 10%
Limit @ phone pro → −2.5% | −0.5% | −1% | −2% | −5%
Margin @ phone pro → $180.01 | $499.90
Order value @ phone pro → $899.96 | $499.90
Spread # @ phone pro → 50,249 | 40 | 50,248 | 80 | 50,247 | 120 | 50,246 | 160 | 1 | 0.2 | 3,127.3 | 3,127.2 | 3,127.1 | 3,127.0 | 0.1
Stop loss @ phone pro → +2.0% | −2.3%
Stop loss covers → 3.3
Stop loss @ glass coin → 133.70 | −$40.44
Stop loss @ phone coin → 133.70 | −$40.44 | 11.6%
Stop loss @ phone trade → +2.6% | −2.0%
Stop loss price: # → 3,033.6
Stop loss price: # @ glass trade → 3,033.6
Stop loss, a price: # → 3064.9
Available @ desk holding → $7,011.11
Available after @ desk ticket → $6,939.74
Avalanche @ glass home → +2.15% | 0.8×
BTC @ glass home → 0
BTC funding @ phone activity → −$0.16
BTC, # traded @ phone markets → $913M | 50,250 | +2.53%
Best and worst @ phone coin → +$83.94
Bid @ desk a → 3,127.3 | −1% | 3,096.1 | −$5.42
Bitcoin @ glass home → +2.53% | 0.9×
Bitcoin @ phone markets → 50,250 | +2.53%
PnL after fees and funding → +$83.94
Chainlink @ glass home → −3.18% | 1.1×
Change stop at # → 157.00
Day @ glass coin → −3.1% | +2.0%
Day @ glass home → +2.5%
Dollars in trading @ phone shift → $12,345.67 | $12,445.67
Dollars in your wallet @ glass home → $717.17
Dollars in your wallet @ glass if → $778
Dollars in your wallet @ glass money → $717.17
Dollars in your wallet @ glass own → $778
Dollars in your wallet @ glass people → $717.17
Dollars in your wallet @ glass shift → $717.17 | $617.17
Dollars in your wallet @ phone own → $778
Dollars in your wallet @ phone shift → $717.17 | $617.17
ETH @ glass home → 1
ETH, # traded @ phone markets → $455M | 3,127.4 | +2.00%
Entry @ phone coin → 149.20 | 1.4%
Est. round trip @ desk a → $0.57
Est. round trip @ desk ticket → $0.62
Estimated gain from now, including the exit fee @ phone exit → +$972.26
Estimated loss from now, including the exit fee @ glass exit → −$156.10 | −$132.13
Estimated loss from now, including the exit fee @ phone exit → −$156.10 | −$132.13
Ethereum @ glass if → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 2,792.8 | $90 | +11.98%
Ethereum @ glass own → +$1.97 | +2.0% | +2.00% | 0.7× | 0.0321 | 2,792.8 | $90 | +11.98%
Ethereum @ phone markets → 3,127.4 | +2.00%
Ethereum never fell # or more from the daily open in the last ~. @ phone trade → 2.0%
Fee @ glass line → $2.01 | $1.54 | $0.60
Fee @ glass sure → $2.35 | $6.62 | $3.84 | $0.39 | $0.83 | $0.23
Fee @ phone line → $2.01
Fee @ phone sure → $2.35 | $6.62 | $3.84 | $0.39 | $0.83 | $0.23
Fees @ glass worth → −$15.47
Fees · Funding @ phone coin → −$1.61
Free to use @ glass margin → $7,011.11 | $6,961.11 | $7,021.11
Available @ glass sure → $7,011.11 | $7,862.92 | $6,977.02 | $6,711.77
Free to use @ phone margin → $7,011.11 | $6,961.11 | $7,021.11
Free to use after → $7,862.92
From now: → −$70.00 | +$117.50
From the mark price now @ phone exit → +4.4% | +11.4% | −1.5%
From the price now @ phone alert → +3.5%
From the price now @ phone exit → −7.4% | +12.4%
From your entry @ glass exit → 149.20 | −$206.01 | 48,700 | +$1,231.58 | +$127.19
From your entry @ phone exit → −$206.01 | +$1,231.58 | +$127.19
From your entry @ phone sure → −$140.30 | +$573.31 | −$206.01 | +$208.21
Highest ever @ glass coin → 211.82 | 4,378.4
Highest ever @ glass home → 70,350
If it fires, your SOL makes @ glass exit → −$1.09
If it fires, your SOL makes @ phone exit → −$1.09
Est. PnL at take profit → +$186.63
If the stop loss fires, # → +2.6% | −2.0% | −$10.50
In a day @ glass trade → −$17.22 | +$14.11
In a week @ glass trade → +$1.61 | +$32.60
Entry price # @ glass coin → 149.20
Entry price # @ phone coin → 149.20
Entry price # @ phone home → 48,700 | 149.20
Entry price @ glass coin → 149.20
Entry price @ glass line → 3,127.7 | +2.0%
Entry price @ phone line → 3,127.7
In this trade @ glass margin → $513.72 | $563.72 | $503.72
In this trade @ phone margin → $513.72 | $563.72 | $503.72
In your wallet, coins and dollars @ column worth → $867
It brings, fees included @ phone close → +$129.31 | −$52.06
It cost so far @ glass coin → −$1.61
It was @ column worth → $10,803.71
It was then → $14,168.73
LINK, # traded @ phone markets → $270K | 14.62 | −3.18%
LTC, # traded @ phone markets → $95.0K | 81.40 | +1.62%
Liq. # @ desk ticket → 167.97
Liquidation @ desk holding → 167.86
Liquidation @ glass coin → 167.86
Liquidation @ glass sure → 167.86 133.48 | 19,344 14,797
Liquidation @ phone sure → 167.86 133.48 | 19,344 14,797
Liquidation of all of it → 168.76
Liquidation then → 167.86 | 169.98 | 167.43
Liquidation then # away → 12.3% | 15% | 20% | 30% | 50% | 10.7%
Litecoin @ glass home → +1.62% | 0.6×
Long @ glass home → 5 | $8,543 | 47,100 | 55,500 | +$263.50 | +15.9%
Long @ glass own → 5 | $8,543 | 47,100 | 55,500
Long @ phone coin → 1.4 | +$83.94
Long @ phone home → $8,543 | 47,100 | 55,500 | +$263.50 | +15.9%
Long @ phone own → $8,543 | 47,100 | 55,500
Margin → $513.72
Margin + fee @ desk a → $488.76 | $0.27
Margin + fee @ desk ticket → $71.09 | $0.28
Margin used @ desk whole → 18.0%
Month @ phone home → 6
Month @ phone markets → 6
Only you have the key @ glass home → $817.56
Open on the desk @ glass coin → 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass done → 48,620 50,990
Open on the desk @ glass home → 48,620 50,990 | 3,021.9 3,161.2
Exit price @ glass line → 3,190.5
Exit price @ phone line → 3,190.5
Price change · # at #, estimated # @ desk a → −5% 2,971.0 −$10.27
Price of one → 160.00
SOL @ phone home → 7
SOL moved up at least # from the daily open on # of the last # complet → 2.01% 0 89 2.01% 0 89
SOL · Price → 149.20 | 140.00
SOL · Size @ desk history → 23 | 6.25
SOL, # traded @ phone markets → $87.4M | 151.30 | −3.07%
Sells → 9.59
Short @ phone coin → 7 | −$48.30 | −9.9%
Short @ phone home → $3,480
Size @ glass sure → 0.085 | 46 | 0.2227 | 0.0297 | 0.3026
Size step @ desk a → $486.33
Size step @ desk ticket → $499.26
Unrealized PnL @ phone coin → −$48.30 | −9.9%
Solana @ glass home → 6.7% | −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 151.20 | $945.00 | −2.95%
Solana @ glass if → −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 135.02 | $844 | +11.98%
Solana @ glass own → −$28.75 | −3.0% | −3.07% | 1.1× | 6.25 | 135.02 | $844 | +11.98%
Solana @ phone markets → 151.30 | −3.07%
Spread # · Slippage # · Both fees # @ desk a → $0.03 $0.00 $0.53
Spread # · Slippage # · Both fees # @ desk ticket → $0.07 $0.00 $0.55
Take profit @ glass sure → +$443.65 | +$59.88
Take profit @ phone trade → 3% | 5% | 8% | 12%
Take profit at # estimated from now @ phone sure → 55,500, | +$443.65
Liquidation price after: → 169.98 | 167.43
Close PnL after fee @ glass line → +$85.91
Close PnL after fee @ phone line → +$85.91
Today @ phone activity → −$2.90
#h volume @ phone coin → $87.4M | $455M
#h volume @ glass coin → $87M | $455M
#h volume @ glass done → $913M
#h volume @ glass home → $913M | $455M
Try #k, # or =#/# · Drag to adjust @ desk a → 2 0.5% 1000 3 | 3064.9
Try #k, # or =#/# · Drag to adjust @ desk ticket → 2 0.5% 1000 3 | 154.33
UNI, # traded @ phone markets → $120K | 6.125 | −2.93%
Uniswap @ glass home → −2.93% | 1.0×
Valid for → 22
What # could do @ glass trade → $500
What happened, newest first @ column room → +$10.33
What is left, at its stop # from now → 47,100, | −$269.96
With this order @ desk a → −5% | −$10.27
Worst price @ desk a → 3,143.1 | 0.5% | 3,143.1 0.5%
Worst price @ desk ticket → 150.54 | 0.5%
Worst price @ phone pro → 49,998 | 49,998 0.5%
Worth @ glass line → $4,466.70 | $875.00
Worth @ phone close → $4,271.17 | $3,480.13
Worth @ phone line → $4,466.70
Order value @ phone sure → $4,271.17 | $12,022.46 | $6,960.26 | $696.49 | $1,492.45 | $899.86
XRP @ glass home → +2.67%
Year @ glass worth → $14,168.73 | +$498.77
Yesterday @ phone activity → +$80.05
You can use # @ glass trade → $4,896.56 | $100 | $500 | $1,000 | $5,000 | $7,011.11
You can use # @ phone pro → $4,896.56
You get @ glass swap → $479.88
You get @ phone swap → $479.88
You get about @ glass exit → $874.52 | $1,062.23
You get about @ glass swap → $302.21
You get about @ phone swap → $302.21
You get about, after fees → $874.52 | $1,062.23
Minimum received → $300.71 | $479.88
You pay at most → $99.99
You sell: # → 0.01
Your coins @ column worth → +$74.95
Your coins @ glass worth → +$69.10
Your trades @ column worth → +$491.66
Your trades @ glass worth → +$445.66
fell in ~. Median move @ glass markets → +1.8% | $1.46B
for a loss of about → $39.56
held ~ → +$83.94
in #h @ glass home → +$498.77 | +3.65%
in #h @ phone coin → 149.90 | 158.40 | 3,021.9 | 3,161.2
in #h @ phone home → +$499
of @ desk ticket → 26.3 | 89
of @ glass activity → 1 | +$83.94 | −$66.22
perpetual @ glass coin → 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass done → 50,250 | +2.53%
perpetual @ phone coin → $151 | 30 | −3.07% | $3,127.4 | +2.00%
rose @ phone markets → 3
rose and @ glass markets → 3
to → 157.00
worth @ glass trade → $8,542.50
worth @ phone trade → $8,542.50
~, ~ · Net PnL → +$83.94
At stop loss @ desk a → −$10.27
Stop loss @ desk a → 3,064.9 | −$10.27
# at worst entry # @ desk a → −$12.70 3,143.1
`;
const TRUE_LATER = `
 @ desk holding → $2.00 | $10.00 | $50.00 | $1,752.77 | $7,011.11 | 144.2
 @ glass alert → 45,225 | 1.2
 @ glass exit → 152.06 | 148.18
 @ glass send → 6,543.21 | 1.2
 @ glass swap → 1.5625
 @ phone coin → $151.30 | $3,127.4
 @ phone home → $13,894.30
 @ phone own → $13,894.30
 @ phone pin → $13,894
 @ phone there → −$45.00 | $13,849.30 | +$316.00 | $14,210.30 | −$470.14 | $13,424.16 | −$605.47 | $13,288.83
 · High @ desk whole → 50,250 | 50,602 | 49,094 | 47,084 | 44,572
 · Low @ desk whole → 50,250 | 49,044 | 48,190 | 47,687 | 46,682 | 44,170 | 41,657 | 45,175 | 42,662 | 40,150
 · SL / TP → 18 | 144.20
# # won @ asked how → 1, 0 | 4, 1 | 26, 15
# # won @ asked my → 26, 15 | 1, 1 | 4, 1 | 21, 14
# # won @ asked what → 4, 1 | 1, 1 | 26, 15
# AAVE → 0.31 | $46.10 | +$1.39 | +3.12%
# AVAX → 4.2 | $89.67 | +$1.89 | +2.15%
# BTC at # @ phone activity → 0.17 47,100 | −$279.64 | 0.17 48,700 | 0.11 47,010 | −$66.22 | 0.11 46,450
# BTC at # @ phone home → 0.17 47,100 | −$279.64 | 0.17 48,700
# BTC at # · fee # @ glass deal → 0.17 48,700 $3.73 | 0.17 47,100 $3.60 | −$275.60 | 0.11 46,450 $2.29 | 0.11 47,010 $2.33 | −$63.93
# BTC at # · fee # @ phone deal → 0.17 48,700 $3.73 | 0.17 47,100 $3.60 | −$275.60
# BTC · # @ phone there → 0.05733 $2,880.78
# BTC · # @ phone trade → 0.01791 $899.96
# BTC, # @ phone there → 0.05733 −$118.01 | 0.03228 −$118.01
# ETH @ desk a → 19.1075 | $59,754.88
# ETH @ glass coin → 0.95
# ETH @ phone coin → 1.9 | $5,942.06 | 0.95
# ETH @ phone home → 0.0321 | $100.39 | +$1.97 | +2.00% | 1.9 | $5,942.06 | 0.95
# ETH @ phone send → 0.0321 | 0
# ETH at # @ glass stories → 1.9 3,301.5
# ETH at # @ phone activity → 1.9 3,301.5 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 1.5 2,366 | −$53.20 | 1.5 2,400 | 3.5 2,439 | +$74.80 | 3.5 2,417 | 1.5 2,457 | +$32.30 | 1.5 2,434 | 1.5 2,411 | −$62.20 | 1.5 2,451 | 3.5 2,493 | +$85.30 | 3.5 2,468 | 1.5 2,511 | +$36.80 | 1.5 2,485 | 1.5 2,456 | −$71.20 | 1.5 2,502 | 3.5 2,547 | +$95.80 | 3.5 2,519 | 1.5 2,565 | +$41.30 | 1.5 2,536 | 1.5 2,501 | −$80.20 | 1.5 2,553 | 3.5 2,601 | +$106.30 | 3.5 2,570 | 1.5 2,619 | +$45.80 | 1.5 2,587 | 1.5 2,546 | −$89.20 | 1.5 2,604 | 3.5 2,655 | +$116.80 | 3.5 2,621 | 1.5 2,673 | +$50.30
# ETH at # @ phone home → 1.9 3,301.5 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7
# ETH · # @ phone trade → 0.159 $497.27
# ETH, # → 1.9 $5,942 | −$330.79 | −42.2%
# LINK → 3.5 | $51.17 | −$1.68 | −3.18%
# SOL @ desk ticket → 3.21 | $485.64
# SOL @ glass coin → 15
# SOL @ glass deal → 30
# SOL @ glass home → 15
# SOL @ glass markets → 15
# SOL @ phone coin → 30 | $4,539.00 | 15
# SOL @ phone deal → 30
# SOL @ phone home → 6.25 | $945.00 | −$28.75 | −2.95%
# SOL at # @ glass stories → 30 140.25 | 23 151.30
# SOL at # @ phone activity → 30 140.25 | 23 151.3 | −$51.48 | 23 149.2 | 6.25 140
# SOL at # @ phone home → 30 140.25 | 23 151.3 | −$51.48 | 23 149.2
# SOL at # · fee # → 30 140.25 $1.89
# SOL open, # → 30 5× | 151.30 | −3.07%
# SOL, # @ glass coin → 30 $4,539 | +$331.50 | +39.4%
# SOL, # @ glass deal → 30 $4,539.00
# SOL, # @ glass exit → 30 $4,539 | +$331.50 | +39.4%
# SOL, # @ glass home → 30 $4,539 | +$331.50 | +39.4%
# SOL, # @ glass margin → 30 $4,539 | +$331.50 | +39.4%
# SOL, # @ glass markets → 30 $4,539 | +$331.50 | +39.4%
# SOL, # @ glass trade → 30 $4,539 | +$331.50 | +39.4%
# UNI → 5.8 | $35.52 | −$1.07 | −2.93%
# USDC @ asked what → 73.4 | 146.25
# USDC @ asked when → 73.4 | 146.25
# USDC @ asked where → 73.4 | 146.25
# a day @ phone home → −$0.41
# above the mark price now → 0.5%
# arrived in your wallet → $60.50
# at # @ glass coin → 40% 144.20
# at # @ glass home → 40% 144.20 | 30 140.25 | 23 151.3 | −$51.48 | 1.9 3,301.5 | 0.17 47,100 | −$279.64 | 23 149.2 | 0.17 48,700 | 1.4 3,190.5 | +$83.94 | 1.4 3,127.7 | 0.11 47,010 | −$66.22 | 0.11 46,450 | 1.5 2,366 | −$53.20 | 1.5 2,400 | 3.5 2,439 | +$74.80 | 3.5 2,417 | 1.5 2,457 | +$32.30 | 1.5 2,434 | 1.5 2,411 | −$62.20 | 1.5 2,451 | 3.5 2,493 | +$85.30 | 3.5 2,468 | 1.5 2,511 | +$36.80
# at # @ glass if → 40% 144.20
# at # @ glass markets → 40% 144.20
# at # @ glass own → 40% 144.20
# at # @ glass stories → 30 140.25 | −$1.89 | 23 149.20 | −$1.54 | 23 151.30 | −$49.87 | 1.9 3,301.5 | −$2.82
# at # @ phone coin → 40% 144.20
# at # @ phone home → 40% 144.20
# at # @ phone own → 40% 144.20
# away @ asked how → 10.8% | 21.7%
# away @ asked when → 10.8% | 21.7%
# away @ asked where → 10.8%
# away @ glass trade → 3.0%
# below now @ glass coin → 11.6% | 4.7%
# below now @ glass home → 11.6% | 4.7%
# below now @ glass markets → 11.6% | 4.7%
# below the price now → 2.0%
# can go @ glass add → $7,000.55
# can go @ glass people → $7,000.55
# can go @ glass send → $7,000.55
# can go @ glass shift → $7,000.55
# can leave now → $7,818.10
# didn’t leave trading → $88.80
# done → 0.4 | 3,310.0 | 5.8%
# each @ phone activity → +$20.48 | −$172.93 | −$51.48 | +$83.94
# each @ phone home → −$172.93 | +$83.94 | −$51.48
# earlier → +$287.60
# ended, # won @ glass coin → +$471.04
# ended, # won @ phone coin → −$51.48 | +$471.04
# ended, # won @ phone home → +$471.04
# ended, ~ @ glass coin → −$51.48
# ended, ~ @ glass home → −$51.48
# ended, ~ @ glass markets → −$51.48
# fee @ glass home → $1.89 | $2.82 | $1.54 | $3.73 | $1.97 | $2.29 | $1.10
# fee @ phone activity → $1.89 | $2.82 | $1.54 | $3.73 | $1.97 | $2.29 | $1.10
# fee @ phone home → $1.89 | $2.82 | $1.54 | $3.73 | $1.97
# in fees in the last ~ → −$26.35
# is on its way to somebody → $146.25 | 1.2
# losing trade, # together → 1 −$330.79
# more → $70.40
# of # SOL @ phone close → 1.2 30
# of # SOL @ phone exit → 18 30
# of # SOL has no stop loss → 18 30
# of # SOL, at # → 12 30 144.20
# of # filled @ desk orders → 0.4 1.9
# of # won @ glass activity → 15 | +$80.05 | 13 | +$137.80 | 14 | −$107.20 | +$54.80 | 16 | +$127.30 | 17 | −$98.20 | 18 | +$50.30 | +$224.10 | 19 | +$116.80 | 20 | −$88.10 | 21 | +$45.80 | 22 | +$106.30 | 23 | −$80.20 | 24 | +$41.30 | 25 | +$95.80 | +$237.70 | 26 | −$71.20 | 27 | +$36.80 | 28 | +$85.30 | 29 | −$62.20 | 30 | +$32.30 | 31 | +$74.80 | 1 | +$42.60 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | $0.00
# of # won @ phone activity → +$471.04 | −$345.86 | −$51.48 | +$83.94
# of # won @ phone home → −$345.86 | +$83.94 | −$51.48
# of everything you have @ glass coin → 6.8% | $945.00 | −$28.75 | −2.95% | 0.7% | $100.39 | +$1.97 | +2.00%
# of everything you have @ glass home → 6.8% | $945.00 | −$28.75 | −2.95%
# of everything you have @ glass markets → 6.8% | $945.00 | −$28.75 | −2.95%
# of it can leave now → $7,818.10
# open → +$0.71
# open trades, # together → 2 +$0.71
# short @ phone money → $800 | $1,516.70 | $2,303.23
# smaller size → $4,302,
# to trading → $73.40
# to ~ → $146.25
# usual @ phone coin → 1.1× | 0.7×
# usual @ phone home → 0.7×
# winning trade, # together → 1 +$331.50
#, # of # @ glass activity → 25% 1 4 | 67% 14 21
#, # of # @ glass home → 25% 1 4
#h high @ desk a → 3,161.2 | −$272.70
#h high @ desk ticket → 158.40 | +$539.99
#h high @ desk whole → 50,990
#h low @ desk a → 3,021.9 | −$537.22
#h low @ desk ticket → 149.90 | +$285.13
#h low @ desk whole → 48,620
, # in fees @ glass home → $2.00 | $1.00
, # in fees @ glass money → $2.00
, # of equity, if that stop loss fills. → 7%
, # of equity. → 6.3%
, # of equity. That liquidates you. → 12%
, # went out → $146.25
, for → 40%
, or press on the chart → 1 | 2 | 3 | 5 | 10 | 20 | 40
, paydays would have added @ phone money → $0
, since you got in → +$592.50 | −$793.63 | −$137.10
. Another @ phone money → $96.78
. Only dollars can leave → $1,202.34
A calm day: none of # moves twice as far as usual @ glass markets → 5
AAVE @ glass place → $46.10
AAVE @ phone place → $46.10
AVAX @ glass place → $89.67
AVAX @ phone place → $89.67
Aave @ asked how → $46.10
Aave @ column room → 0.3%
Aave @ column worth → 0.3%
Aave @ glass home → +3.12% | 1.1× | 0.31 | 148.70 | +$1.39 | $46.10
Aave @ glass if → +3.12% | 1.1× | 0.31 | 148.70 | +$1.39 | $46.10
Aave @ glass money → 0.31 | 148.70 | +$1.39 | $46.10 | +3.12%
Aave @ glass own → +3.12% | 1.1× | 0.31 | 148.70 | +$1.39 | $46.10
Aave @ glass place → 0.31 | $46.10 | +3.12%
Aave @ glass worth → $46.10 | 0.3%
Aave @ phone home → 0.3% | 148.70 | +3.12%
Aave @ phone money → 0.3%
Aave @ phone place → 0.31 | $46.10 | +3.12%
Aave @ phone worth → 0.3%
Add # of margin to your SOL long. The exchange then closes it by force → $50 169.98 167.86
Alert · SOL rose to # → 149.50
All it costs, fees included → $0.05
All of it now → +$329.61
All of them, fees inside @ phone activity → +$73.70 | −$313.40
All of them, fees inside @ phone home → −$313.40
All your places together → $13,894.30
Amount @ glass people → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass stories → $73.40 | −$147.25
Arrives @ glass add → $6,542.21
Arrives @ glass money → $1.20
Arrives @ glass people → $6,542.21
Arrives @ glass send → $6,542.21
Arrives @ glass shift → $6,542.21
Arrives @ phone shift → $1.20
Ask @ desk whole → 50,251
At market, at least # → 49,998
Limit price @ phone swap → +1.0% | +1% | +2% | +3% | +5% | −1.0% | −1% | −2% | −3% | −5%
Limit price @ phone close → +1.0% | +1% | +2% | +3% | +5% | −1.0% | −1% | −2% | −3% | −5%
Limit price @ phone trade → +1.1%
Limit price, a price: # → 152.71
Limit price, a price: # @ phone close → 149.79 | 152.71
Limit price, a price: # @ phone swap → 149.69 | 152.71
At take profit, # → −4.5% | +$39.31
At worst @ asked what → −$1,375.79 | −$4,666.80 | −$846.41 | −$2,247.64
At worst @ glass if → −$1,376
BTC @ phone pro → 50,254 | 120 | 50,253 | 90 | 50,252 | 60 | 50,251 | 30 | 50,250
Bitcoin never rose # or more from the daily open in the last ~. @ phone there → 3.5%
Bitcoin never rose # or more from the daily open in the last ~. @ phone trade → 1.9%
ETH @ phone pro → 3,127.8 | 120 | 3,127.7 | 90 | 3,127.6 | 60 | 3,127.5 | 30 | 3,127.4
Est. fill @ phone pro → 50,249 | 3,127.3
How much of the most you can use · # @ phone pro → 0%
Leverage @ phone pro → 1× | 8
Liquidation @ phone trade → 459,447
Long # open @ phone pro → 1.9 | 3,127.4 | +2.00%
Spread # @ phone pro → 50,249 | 40 | 50,248 | 80 | 50,247 | 120 | 50,246 | 160 | 1 | 0.2 | 3,127.3 | 3,127.2 | 3,127.1 | 3,127.0 | 0.1
Stop loss @ desk a → +1% | +2% | +3% | +5%
Stop loss @ phone pro → +2.0%
Stop loss @ phone trade → −2.0% | +1.9%
Stop loss price: # → 51,758
Stop loss price: # @ glass trade → 51,758
Stop loss # · from now → 150.00 | −$31.11
Stop loss @ glass coin → 133.70 | −$40.44 | 144.20
Stop loss @ glass home → 133.70 | −$40.44 | 144.20
Stop loss @ glass markets → 133.70 | −$40.44 | 144.20
Stop loss @ phone coin → 144.20 | 133.70 | −$40.44 | 11.6%
Stop loss at #, estimated → 144.20 | 3,010.0 | 2,800.0 | −$53.28 | −$26.92
Stop loss at #, estimated from now → 150.00 | −$31.11
Stop loss for a part → 144.20 | 4.7%
Stop loss, a price: # → 3064.9
Available @ desk account → $7,432.10
Available @ desk holding → $7,011.11
Available @ desk market → $7,209.04
Available @ desk sure → $7,432.10 | $7,382.10
Available @ desk whole → $5,520.10 | $7,432.10
Available after @ desk ticket → $7,334.93
Available now # → $7,432.10
Avalanche @ asked how → $89.67
Avalanche @ column room → 0.6%
Avalanche @ column worth → 0.6%
Avalanche @ glass home → +2.15% | 0.8× | 4.2 | 21.35 | +$1.89 | $89.67
Avalanche @ glass if → +2.15% | 0.8× | 4.2 | 21.35 | +$1.89 | $89.67
Avalanche @ glass money → 4.2 | 21.35 | +$1.89 | $89.67 | +2.15%
Avalanche @ glass own → +2.15% | 0.8× | 4.2 | 21.35 | +$1.89 | $89.67
Avalanche @ glass place → 4.2 | $89.67 | +2.15%
Avalanche @ glass worth → $89.67 | 0.6%
Avalanche @ phone home → 0.6% | 21.35 | +2.15%
Avalanche @ phone money → 0.6%
Avalanche @ phone place → 4.2 | $89.67 | +2.15%
Avalanche @ phone worth → 0.6%
Average loss @ glass activity → −$132.45 | −$80.20
Average loss @ glass home → −$132.45
Average loss @ phone activity → −$97.72 | −$132.45
Average loss @ phone home → −$132.45
Average trade @ glass activity → −$78.35 | +$23.97
Average trade @ glass home → −$78.35
Average trade @ phone activity → +$2.83 | −$78.35
Average trade @ phone home → −$78.35
Average win @ glass activity → +$83.94 | +$76.05
Average win @ phone activity → +$76.58 | +$83.94
BTC @ glass home → 0
BTC cost you most: # → −$346.00
BTC long #, ending not known → −$279.64
BTC long, ~ → −$279.64
BTC sold → −$275.60
BTC trades → −$346.00
BTC · Amount → −$0.14 | −$275.60 | −$0.15 | −$0.16 | −$3.73 | −$63.93 | −$2.29
BTC · At stop → −$10.51
BTC · Margin @ desk a → $499.97
BTC · Margin @ desk whole → $499.97
BTC · Price @ desk last → 47,800
BTC · Price @ desk orders → 47,800
BTC · Size @ desk last → 0.05
BTC · Size @ desk orders → 0.05
BTC · Size @ desk whole → 0.0099
BTC · Value @ desk whole → $497.48
Margin in use → $1,982.06
Behind your open positions → $1,982.06
Best and worst @ phone coin → −$51.48 | +$137.80 | −$116
Best and worst @ phone home → +$137.80 | −$116
Bid @ desk whole → 50,249
Bitcoin @ glass home → +2.53% | 0.9×
Bitcoin @ phone markets → 50,250 | +3.81% | +2.5%
Bitcoin @ phone own → 50,250 | +2.53%
Bitcoin never fell # or more from the daily open in the last ~. → 6.7%
Booked since ~ @ asked how → −$346.00 | −$53.37 | +$468.22
Booked since ~ @ asked what → −$53.37 | −$346.00 | +$468.22
PnL after fees and funding → +$83.94
Buy # @ glass coin → 2.35 | 141.70 | 6.3% | 0.6 | 2,951.3 | 5.6%
Buy # @ glass home → 2.35 | 141.70 | 6.3%
Buy # @ glass markets → 2.35 | 141.70 | 6.3%
Buy # @ phone coin → 2.35 | 141.70 | 6.3% | 0.6 | 2,951.3 | 5.6%
Buy # @ phone home → 0.6 | 2,951.3 | 5.6%
Buy # BTC @ asked open → 0.05
Buy # BTC @ glass home → 0.05 | 47,800 | 4.9%
Buy # BTC @ glass if → 0.05 | 47,800 | 4.9%
Buy # BTC @ glass next → 0.05 | 47,800 | 4.9%
Buy # BTC @ glass own → 0.05 | 47,800 | 4.9%
Buy # BTC @ glass told → 0.05 | 47,800 | 4.9%
Buy # BTC @ phone done → 0.05 | 47,800 | 4.9%
Buy # BTC @ phone home → 0.05 | 47,800 | 4.9%
Buy # BTC @ phone next → 0.05 | 47,800 | 4.9%
Buy # BTC @ phone own → 0.05 | 47,800 | 4.9%
Buy # BTC @ phone told → 0.05 | 47,800 | 4.9%
Buy # ETH @ asked open → 0.6
Buy # ETH @ glass home → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ glass if → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ glass next → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ glass own → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ glass told → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ phone done → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ phone home → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ phone next → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ phone own → 0.6 | 2,951.3 | 5.6%
Buy # ETH @ phone told → 0.6 | 2,951.3 | 5.6%
Buy # SOL @ asked open → 2.35
Buy # SOL @ glass home → 2.35 | 141.70 | 6.3%
Buy # SOL @ glass if → 2.35 | 141.70 | 6.3%
Buy # SOL @ glass next → 2.35 | 141.70 | 6.3%
Buy # SOL @ glass own → 2.35 | 141.70 | 6.3%
Buy # SOL @ glass told → 2.35 | 141.70 | 6.3%
Buy # SOL @ phone done → 2.35 | 141.70 | 6.3%
Buy # SOL @ phone home → 2.35 | 141.70 | 6.3%
Buy # SOL @ phone next → 2.35 | 141.70 | 6.3%
Buy # SOL @ phone own → 2.35 | 141.70 | 6.3%
Buy # SOL @ phone told → 2.35 | 141.70 | 6.3%
Buy #. Arrows move it, Enter reviews. → 47,800
Buy limit @ desk a → 2,951.3 | −$672.71
Buy limit @ desk whole → 47,800
By its price @ glass deal → −$272.00 | +$87.92 | −$61.60
By its price @ phone deal → −$272.00
Can leave now @ glass home → $7,000.55 | $13,003.34
Can leave now @ glass place → $7,000 | $817
Can leave now @ phone home → $7,818.10 | $7,000.55
Can leave now @ phone money → $7,818.10 | $7,000.55
Can leave now @ phone place → $7,000.55 | $817.55
Chainlink @ asked how → $51.17
Chainlink @ column room → 0.4%
Chainlink @ column worth → 0.4%
Chainlink @ glass home → −3.18% | 1.1× | 3.5 | 14.62 | −$1.68 | $51.17
Chainlink @ glass if → −3.18% | 1.1× | 3.5 | 14.62 | −$1.68 | $51.17
Chainlink @ glass money → 3.5 | 14.62 | −$1.68 | $51.17 | −3.18%
Chainlink @ glass own → −3.18% | 1.1× | 3.5 | 14.62 | −$1.68 | $51.17
Chainlink @ glass place → 3.5 | $51.17 | −3.18%
Chainlink @ glass worth → $51.17 | 0.4%
Chainlink @ phone home → 0.4% | 14.62 | −3.18%
Chainlink @ phone money → 0.4%
Chainlink @ phone place → 3.5 | $51.17 | −3.18%
Chainlink @ phone worth → 0.4%
Changed what you have by → $0.00 | −$147.25
Close # of ETH → 25% | −$83.57
Close # of your # SOL long at market, at no less than #. At the price  → 7.5 30 149.78 $82.17 150, 144.2
Close # positions at market: ETH long # and SOL long #. At the prices  → 2 1.9 30 $10.26 1 1.5 3,310 47,800
Closed → −$51.48
Closed, whole or in part @ asked how → −$51.00 | −$293.98 | −$61.60 | +$141.52
Closed, whole or in part @ asked my → +$141.52 | +$140.00 | −$293.98 | +$486.50
Closed, whole or in part @ asked what → −$293.98 | +$87.92 | +$141.52
Coins @ desk account → $1,202.34
Coins @ desk whole → $1,202.34
Coins @ glass home → $1,202.34 | 8.6%
Coins @ glass money → $1,202.34 | 8.6%
Costs covered @ desk a → 3,304.9 | +$0.18
Costs covered @ desk ticket → 140.40 | +$45.86
Cross · # @ desk a → 8×
Cross · # @ desk whole → 1×
Current exits @ desk a → −$633.88 | −5%
Current exits @ desk ticket → +$105.95 | −5%
Day @ glass coin → −3.1% | +2.0%
Day @ glass exit → −3.1%
Day @ glass home → −3.1%
Day by day. Enter shows what happened on it · Monday ~, # → −$64.53 | $0.00
Day by day. Enter shows what happened on it · Sunday ~, # → $0.00
Day by day. Enter shows what happened on it · Today, # → −$334.08
Dec @ glass activity → 2 | 3 | 4 | 5 | 6 | $0.00
Dec @ glass home → 2 | 3 | 4 | 5 | 6 | $0.00
Dismiss: SOL stop loss only covers #. Its worst day this year would co → 40% $102
Dollars @ asked how → $11,801.00 | $717.17
Dollars @ column room → 90.6%
Dollars @ column worth → 90.6%
Dollars @ glass home → 90.6% | $717.17
Dollars @ glass if → 90.6%
Dollars @ glass own → 90.6%
Dollars @ glass place → $11,801.00 | $717.17
Dollars @ glass worth → $12,591.57 | 90.6%
Dollars @ phone home → 90.6%
Dollars @ phone money → 90.6%
Dollars @ phone place → $11,801.00 | $717.17
Dollars @ phone worth → 90.6%
Dollars in trading @ glass home → $11,801.00
Dollars in trading @ glass if → $11,801.00
Dollars in trading @ glass own → $11,801.00
Dollars in trading @ phone home → $11,801.00
Dollars in trading @ phone own → $11,801.00
Dollars in trading @ phone shift → $11,801.00 | $11,802.20
Dollars in trading then → $11,551.00
Dollars in your wallet @ glass add → $717.17 | $7,259.38
Dollars in your wallet @ glass home → $717.17
Dollars in your wallet @ glass money → $717.17 | $715.97
Dollars in your wallet @ glass people → $717.17 | $7,259.38
Dollars in your wallet @ glass send → $717.17 | $7,259.38
Dollars in your wallet @ glass shift → $717.17 | $7,259.38
Dollars in your wallet @ phone shift → $717.17 | $715.97
E → −$330.79 | −$318.56
ETH @ glass home → 1
ETH @ phone home → 8
ETH @ phone own → 8
ETH buy at #, BTC buy at # SOL coin, buy at # → 2,951.3 47,800, 141.70
ETH buy at #, BTC buy at # SOL coin, buy at #, SOL coin, stop at # → 2,951.3 47,800, 141.70 133.70
ETH fell to # → 3,150
ETH has no stop loss. # lower · Liquidation: → 10.8% | −$640.02
ETH has no stop loss: # at worst, if it falls #. → $746.06 10.8%
ETH has no stop loss: # at worst, if it falls #.,Everything # lower: a → $746.06 10.8% 20% $1,376, 12% 25% 18 30 $828.78 21.7%
ETH is nearest, # away → 10.8%
ETH is nearest: its price has to fall # → 10.8%
ETH long → −$330.79 | $742.76
ETH long # → 8× | −$330.79
ETH long #, at # @ asked how → 8× $2,790.55
ETH long #, at # @ asked when → 8× 2,790.6
ETH long #, at # @ asked where → 8× 2,790.6
ETH long #, ending not known @ glass activity → +$83.94 | +$59.30 | +$137.80 | −$107.20 | +$54.80 | +$127.30 | −$98.20 | +$50.30 | +$116.80 | −$89.20 | +$45.80 | +$106.30 | −$80.20 | +$41.30 | +$95.80 | −$71.20 | +$36.80 | +$85.30 | −$62.20 | +$32.30 | +$74.80 | −$53.20
ETH long, # → $5,942.06 | 8×
ETH long, # so far · ETH long, # so far → −$330.79 −$330.79
ETH long, ~ → +$137.80 | +$127.30 | +$116.80 | +$106.30 | +$95.80 | −$116.20 | −$107.20 | −$98.20 | −$89.20 | +$83.94 | −$53.20
ETH made you #. Everything else together lost #. → $468.22 $399.37
ETH sell at # → 3,310.0
ETH sold @ column room → +$85.91 | −$52.10 | +$75.90 | +$33.40 | −$61.10 | +$86.40 | +$37.90 | −$70.10 | +$96.90 | +$42.40 | −$79.10 | +$107.40 | +$46.90 | −$88.10 | +$117.90 | +$51.40 | −$97.10 | +$128.40
ETH · Amount → −$2.82 | +$85.91 | −$1.97 | −$52.10 | −$1.10 | +$75.90 | +$33.40 | −$61.10 | +$86.40 | +$37.90 | −$70.10 | +$96.90 | +$42.40 | −$79.10 | +$107.40 | +$46.90 | −$88.10 | +$117.90 | +$51.40 | −$97.10
ETH · Entry → 3,301.5
ETH · Filled @ desk last → 0 | 0.4
ETH · Filled @ desk orders → 0 | 0.4 | 1.9
ETH · Liquidation → 2,790.6 | 10.8%
ETH · Margin @ desk a → $62.47
ETH · Margin @ desk whole → $742.76
ETH · Market → 8
ETH · Unrealized PnL / ROE → −$330.79 | −42.2%
ETH · Price @ desk last → 2,951.3 | 3,310.0
ETH · Price @ desk orders → 2,951.3 | 3,310.0
ETH · Size @ desk last → 1.9 | 0.6
ETH · Size @ desk orders → 0.6 | 1.9
ETH · Size @ desk whole → 1.9
ETH · Value @ desk last → $5,942.06
ETH · Value @ desk whole → $5,942.06
ETHC · Price → 3,149.2
ETHC · Side → 25% | −$83.57
ETHC · Size → 0.475
Entry @ desk a → 3,301.5 | −$6.28
Entry @ desk holding → 140.25 | 30
Entry @ desk ticket → 140.25 | +$43.16
Entry @ phone coin → 140.25 | 7.3% | 3,301.5 | 5.6%
Entry @ phone home → 3,301.5 | 5.6%
Equity # @ desk a → $11,766.22
Equity # @ desk ticket → $11,800.70
Equity @ desk market → $11,577.94
Equity @ desk sure → $11,801.00 | $11,800.30 | $11,794.75
Est. fee → $5.77
Est. PnL → −$559.82
Ethereum @ asked what → $100.39
Ethereum @ glass home → +2.00% | 0.7× | 0.0321 | 3,127.4 | +$1.97 | $100.39
Ethereum @ glass if → +2.00% | 0.7× | 0.0321 | 3,127.4 | +$1.97 | $100.39
Ethereum @ glass own → +2.00% | 0.7× | 0.0321 | 3,127.4 | +$1.97 | $100.39
Ethereum @ phone home → 3,127.4 | +2.00% | 0.7%
Ethereum @ phone markets → 3,127.4 | +3.81% | +2.0%
Ethereum never fell # or more from the daily open in the last ~. @ phone trade → 2.0%
Everything # lower: at worst → 20% | −$1,376
Everything # lower: at worst about −⁠# # of equity. That liquidates yo → 20% $1,376, 12%
Everything you have @ glass home → $13,894.30
Everything you have @ glass if → $13,894.30
Everything you have @ glass money → $13,894.30
Everything you have @ glass own → $13,894.30
Everything you have @ phone home → $13,894 | 30
Everything you have @ phone own → $13,894 | 30
Everything you’d have → $13,849.30 | −$45.00 | $14,210.30 | +$316.00 | $13,424.16 | −$470.14 | $13,288.83 | −$605.47
Everything, before fees → −$1,234 | +$1,125
Fee @ glass if → $0.63 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $1.00
Fee @ glass line → $2.01 | $1.54 | $0.60
Fee @ glass stories → −$1.00 | $1.89 | $1.57 | $2.82
Fee @ phone line → $2.01
Fee inside it @ glass lines → $1.00
Fees @ asked how → −$2.20 | −$24.06 | −$2.93 | −$74.75
Fees @ asked my → −$74.75 | −$2.20 | −$24.06 | −$46.20
Fees @ asked what → −$24.06 | −$26.35 | −$7.71 | $0.00 | −$74.75
Fees @ glass activity → −$26.35 | −$45.10
Fees @ glass deal → −$7.33 | −$3.98 | −$1.89 | −$4.62
Fees @ glass home → −$26.35
Fees @ phone deal → −$7.33 | −$1.89
Fees · Funding @ phone coin → −$1.89 | −$2.82
Fees · Funding @ phone home → −$2.82
For futures → $11,801.00
Free → $7,000.55 | 50.4%
Free to use @ glass margin → $7,011.11 | $7,027.70
Free to use @ phone margin → $7,011.11 | $7,012.31
Friday ~ @ glass home → +$32.30
Friday ~ @ phone activity → +$32.30 | −$80.20
Friday ~, #, # of # won → +$127.30 1 1 | −$80.20 0 1 | +$32.30 1 1
Friday ~, #, no closed trades → $0.00
From entry → +$216.10
From now: → −$18.88
From the mark price now @ phone exit → +0.5%
From the price now @ phone alert → −10.0%
From the price now @ phone exit → −2.0% | +5.0%
From trading → $60.50
Funding @ asked my → −$0.52 | $0.00
Funding @ asked what → −$0.52 | −$0.16 | $0.00
Funding @ glass activity → −$0.52 | $0.00
Funding @ glass deal → −$0.31 | $0.00
Funding @ phone deal → −$0.31 | $0.00
Funding, past ~ @ desk holding → −$0.07
Funding, past ~ @ desk market → $0.00
Furthest in ~ → $3,127.4
Highest ever @ glass coin → 211.82 | 4,378.4
Highest ever @ glass home → 211.82
How much of the trade · # @ phone close → 4%
Hyperliquid @ column worth → $13,003.34
Hyperliquid @ glass worth → $13,003.34
Hyperliquid @ phone home → $13,003.34
Hyperliquid @ phone money → $13,003.34
Hyperliquid @ phone worth → $13,003.34
If Bitcoin falls #, nothing changes for you → 10% | 6.5% | 60%
If Bitcoin rises #, nothing changes for you → 5.0%
If ETH falls #, your ETH and your long cost about # together. → 10% $614
If Ethereum falls #, you lose # → 7.3% $470.14
If Ethereum goes to zero, you lose # → $704.23
If Ethereum rises #, you make # → 100% $1,625.25
If Solana falls #, you lose # → 14% $605.47 | 20% $787.99
If Solana rises #, you make # → 20% $1,096.80
If everything falls #, you lose # → 10% $1,233.61 | 25% $2,052.18
If everything goes to zero, you lose # → $4,471.34
If it fires, your SOL makes @ glass exit → +$50.01
If it fires, your SOL makes @ phone exit → +$50.01
Est. PnL at take profit → +$116.40
If the stop loss fires, # → −2.0% | +1.9% | −$18.04
If the stop loss only fills at # → 2,979.9 | −$37.10 | 2,772.0 | −$61.74
If you get in at # → 3,127.5 | −$26.92
If your buy of # SOL at # fills → 2.35 141.70 | −$27.50 | −$48.74
If you’re wrong there, → 1%
In a day @ glass exit → −$156.32 | +$128.05 | −$32.55 | +$26.66
In a week @ glass exit → +$14.62 | +$295.94 | +$3.04 | +$61.61
Entry price # @ glass coin → 140.25 | 3,301.5
Entry price # @ glass home → 3,301.5 | 140.25
Entry price # @ glass if → 3,301.5 | 140.25
Entry price # @ glass markets → 140.25
Entry price # @ glass own → 3,301.5 | 140.25
Entry price # @ phone coin → 140.25 | 3,301.5
Entry price # @ phone home → 3,301.5 | 140.25
Entry price # @ phone own → 3,301.5 | 140.25
Entry price @ glass coin → 140.25 | 3,301.5
Entry price @ glass deal → 48,700 | 3,127.7 | 140.25 | 46,450
Entry price @ glass exit → 140.25
Entry price @ glass home → 140.25
Entry price @ glass line → 3,127.7 | +2.0% | 149.20 | −1.4%
Entry price @ glass margin → 140.25
Entry price @ glass markets → 140.25
Entry price @ glass stories → 140.25 | 149.20 | 3,301.5
Entry price @ glass trade → 3,301.5 | 140.25
Entry price @ phone line → 3,127.7
In coins. Only dollars can be withdrawn → $1,202.34
In this trade @ glass margin → $513.72 | $497.13
In this trade @ phone margin → $513.72 | $512.52
In trading @ asked how → $11,801.00
In your account at Hyperliquid. Only you can take it out @ glass money → $1.20 | $13,003.34 | $250.00
In your account at Hyperliquid. Only you can take it out @ phone place → $13,003.34
In your wallet @ phone home → 0.0321 | $100.39 | +2.00%
Isolated · # → 5×
It brings @ glass if → +$82.17
It brings, fees included @ phone close → +$13.14
It cost so far @ glass coin → −$1.89 | −$2.82
It cost so far @ glass exit → −$1.89
It cost so far @ glass home → −$1.89
It cost so far @ glass margin → −$1.89
It cost so far @ glass markets → −$1.89
It cost so far @ glass trade → −$2.82 | −$1.89
It made → −$51.48
It was under the smallest amount and doesn’t come back → +$3.20
Kept back → $2,818.39 | 20.3%
LINK @ glass place → $51.17
LINK @ phone place → $51.17
LTC @ column room → 0.2%
LTC @ column worth → 0.2%
LTC @ glass home → 0.27 | 81.40 | +$0.35 | $21.98 | +1.62%
LTC @ glass if → 0.27 | 81.40 | +$0.35 | $21.98 | +1.62%
LTC @ glass money → 0.27 | 81.40 | +$0.35 | $21.98 | +1.62%
LTC @ glass own → 0.27 | 81.40 | +$0.35 | $21.98 | +1.62%
LTC @ glass place → $21.98 | 0.27 | +1.62%
LTC @ glass worth → $21.98 | 0.2%
LTC @ phone place → $21.98 | 0.27 | +1.62%
LTC @ phone worth → 0.2%
LTC, XRP → $34.88 | +$0.69
Leverage → 4 | 8
Liq. → 10.8%
Liquidation @ desk a → 2,790.6 | −$941.81
Liquidation @ desk holding → 167.86
Liquidation @ desk sure → 118.40 | 118.43 | 167.86 | 169.98
Liquidation @ desk ticket → 118.40 | −$349.92
Liquidation @ glass coin → 118.40 | 2,790.6
Liquidation @ glass exit → 118.40
Liquidation @ glass home → 118.40
Liquidation @ glass margin → 118.40
Liquidation @ glass markets → 118.40
Liquidation @ glass trade → 2,790.6 | 118.40
Liquidation then → 167.86 | 167.80
Liquidation then # away → 10.5%
Liquidation, from entry @ phone coin → 118.40 | −$349.92 | 21.7% | 2,790.6 | −$941.81 | 10.8%
Liquidation, from entry @ phone home → 2,790.6 | −$941.81 | 10.8%
Litecoin @ glass home → +1.62% | 0.6×
Long #, ~: # → 1.5 −$116.20 | 1.5 +$59.30 | 3.5 +$137.80 | 1.5 −$107.20 | 1.5 +$54.80 | 3.5 +$127.30 | 1.5 −$98.20 | 1.5 +$50.30 | 3.5 +$116.80 | 1.5 −$89.20 | 1.5 +$45.80 | 3.5 +$106.30 | 1.5 −$80.20 | 1.5 +$41.30 | 3.5 +$95.80 | 1.5 −$71.20 | 1.5 +$36.80 | 3.5 +$85.30 | 1.5 −$62.20 | 1.5 +$32.30 | 3.5 +$74.80 | 1.5 −$53.20 | 1.4 +$83.94
Long @ glass coin → 1.4 | +$83.94 | 1.5 | −$53.20 | 3.5 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20
Long @ glass home → 8 | $5,942 | 5 | $4,539
Long @ glass if → 8 | $5,942 | 5 | $4,539
Long @ glass own → 8 | $5,942 | 5 | $4,539
Long @ phone coin → 5 | +$331.50 | +39.4% | 8 | −$330.79 | −42.2% | 1.4 | +$83.94 | 1.5 | −$53.20 | 3.5 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20 | +$106.30 | +$45.80 | −$89.20 | +$116.80 | +$50.30 | −$98.20 | +$127.30 | +$54.80
Long @ phone home → $5,942 | $4,539 | 8 | −$330.79 | −42.2% | 1.4 | +$83.94 | 1.5 | −$53.20 | 3.5 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20 | +$106.30 | +$45.80 | −$89.20 | +$116.80 | +$50.30 | −$98.20 | +$127.30 | +$54.80
Long @ phone own → $5,942 | $4,539
Lost # since ~, past the # limit you set. No new trades until midnight → $544.67 $500
Margin → $513.72
Margin + fee @ desk a → $6,693.08 | $32.71
Margin + fee @ desk ticket → $96.90 | $0.27
Margin used @ desk account → 14.0%
Margin used @ desk whole → $1,650.56
Mark @ desk a → +5% | 3,127.4 | −$336.88
Mark @ desk ticket → +5% | 151.30 | +$327.11
Mark @ desk whole → 50,250
Median move → +3.8%
Monday ~ @ glass activity → −$64.53 | $0.00
Monday ~ @ phone activity → −$64.53 | −$71.20 | +$116.80
Monday ~, #, # of # won @ glass activity → −$64.53 0 1 | +$59.30 1 1 | +$116.80 1 1 | −$71.20 0 1
Monday ~, #, no closed trades → $0.00
Transfer arrives → +$73.40
Month @ phone markets → 8
No take profit @ glass home → −$330.79 | −42.2% | +$331.50 | +39.4%
No take profit @ glass if → −$330.79 | −42.2% | +$331.50 | +39.4%
No take profit @ glass own → −$330.79 | −42.2% | +$331.50 | +39.4%
No take profit @ phone home → −$330.79 | −42.2% | +$331.50 | +39.4%
No take profit @ phone own → −$330.79 | −42.2% | +$331.50 | +39.4%
Not credited: # → $3.20
Not known → 1 | 14
Not moved: # to your wallet → $87.80
Nov @ glass activity → 17 | 18 | 19 | 20 | 21 | 22 | $0.00 | −$53.20
Nov @ glass home → 17 | 18 | 19 | 20 | 21 | 22 | $0.00
Now # of # SOL has no stop loss. This one is for all of it. → 18 30
Now @ desk a → $7,432.10
Now @ desk ticket → $7,432.10
Now @ glass stories → 151.30 | 3,127.4
Now it brings → −$83.57
Oct → +$59.30
October # was your best month, # → 2026 +$440.30
Of everything you have → 6.8% | 0.7%
On its way @ asked how → $73.40
On its way @ glass home → $73.40 | 0.5% | +$73.40
On its way @ glass money → $73.40 | 0.5%
Only # of your # SOL long have a stop loss, at #. → 12 30 144.2
Only you have the key @ glass home → $817.56
Only you have the key @ glass money → $1.20 | $817.56 | $249.00
Stop loss, a price: # @ phone pro → 3189.9
Unrealized PnL @ desk account → +$0.71
Unrealized PnL @ desk market → −$222.35
Unrealized PnL @ desk whole → +$0.71
Open on the desk @ glass coin → 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass done → 48,620 50,990
Open on the desk @ glass home → 149.90 158.40
Open orders → 6
Open since ~, ~ → +$329.61
Open positions @ glass home → +$0.71
Open positions @ glass if → +$0.71
Open positions @ glass own → +$0.71
Open positions @ phone home → +$0.71
Open positions @ phone own → +$0.71
Order → 4.9%
Exit price @ glass deal → 47,100 | 3,190.5 | 47,010
Exit price @ glass line → 3,190.5 | 151.30
Exit price @ glass stories → 151.30
Exit price @ phone line → 3,190.5
Price change · # at #, estimated # @ desk a → −5% 2,971.0 −$633.88
Price change · # at #, estimated # @ desk ticket → −5% 143.74 +$105.95
Price now @ glass if → 151.29 | 3,127.5 | 50,251 | 151.21 | 2,973.8
Price of one → 152.71
Est. fill @ phone close → 151.29
Profit factor @ glass activity → 0.21 | 1.90
Profit factor @ glass home → 0.21
Profit factor @ phone activity → 1.07 | 0.21
Profit factor @ phone home → 0.21
Ready → 3,149.2 | 0.475
S @ glass activity → +$331.50
S @ glass alert → 149.50
SOL @ glass home → 0
SOL @ phone home → 5
SOL @ phone own → 5
SOL stop loss only covers #. Its worst day this year would cost you #  → 40% $102
SOL stop loss, # of it → 40% | 144.20 | 4.7%
SOL bought → −$49.87
SOL bought # at #, ~ → 30 140.25
SOL long → +$331.50 | $1,239.30
SOL long # @ asked my → 5× | +$331.50
SOL long # @ asked open → 5× | +$331.50
SOL long # @ asked which → 5× | +$331.50
SOL long # @ phone exit → 5× | 151.30 | −3.07%
SOL long #, at # @ asked how → 5× $118.4
SOL long #, at # @ asked when → 5× 118.40
SOL long, # → $4,539.00 | 5×
SOL long, # so far · SOL long, # so far → +$331.50 +$331.50
SOL long, stop loss at # → $144.2
SOL short #, ending not known → −$51.48
SOL short, ~ → −$51.48
SOL trades → −$53.37
SOL · Amount → −$1.89 | −$49.87 | −$0.07 | −$1.54
SOL · Distance → 24.2%
SOL · Entry → 140.25
SOL · Filled → 0
SOL · Liquidation @ desk a → 114.61
SOL · Liquidation @ desk whole → 118.40 | 21.7%
SOL · Margin @ desk a → $99.75
SOL · Margin @ desk whole → $907.80
SOL · Market → 5
SOL · Unrealized PnL / ROE → +$331.50 | +39.4%
SOL · Price → 144.20 | 141.70
SOL · Size @ desk last → 30 | 12 | 2.35
SOL · Size @ desk orders → 12 | 2.35
SOL · Size @ desk whole → 30
SOL · Value @ desk last → $4,539.00
SOL · Value @ desk whole → $4,539.00
SOL, ETH: # so far. Show them · SOL, ETH: # so far. Show them → +$0.71 +$0.71
SOL: # of # has no stop loss: # at worst, if it falls #. → 18 30 $828.78 21.7%
Saturday ~ @ glass home → +$74.80
Saturday ~ @ phone activity → +$74.80 | +$41.30
Saturday ~, #, # of # won → −$98.20 0 1 | +$41.30 1 1 | +$74.80 1 1
Saturday ~, #, no closed trades → $0.00
Sell # → 1.9
Sell # ETH @ asked open → 1.5
Sell # ETH @ glass home → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ glass if → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ glass next → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ glass own → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ glass told → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ phone done → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ phone home → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ phone next → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ phone own → 1.5 | 3,310.0 | 5.8%
Sell # ETH @ phone told → 1.5 | 3,310.0 | 5.8%
Sell limit → 3,310.0 | +$11.36
Short @ glass coin → 23
Short @ glass home → 23
Short @ glass markets → 23
Short @ phone coin → 23 | −$51.48
Short @ phone there → 0.05733
Show → 4
Show older → $13,894
Size @ desk holding → 30
Size @ glass if → 7.5 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
Unrealized PnL @ phone coin → +$331.50 | +39.4% | −$330.79 | −42.2%
Unrealized PnL @ phone home → −$330.79 | −42.2%
Solana @ column room → 6.8%
Solana @ column worth → 6.8%
Solana @ glass home → 6.8% | 7 | −3.07% | 1.1× | 6.25 | 151.20 | −$28.75 | $945.00 | −2.95%
Solana @ glass if → 6.8% | 7 | −3.07% | 1.1× | 6.25 | 151.20 | −$28.75 | $945.00 | −2.95%
Solana @ glass own → 6.8% | 7 | −3.07% | 1.1× | 6.25 | 151.20 | −$28.75 | $945.00 | −2.95%
Solana @ glass worth → $945.00 | 6.8%
Solana @ phone home → 151.30 | −3.07% | 6.8%
Solana @ phone markets → 151.30 | +3.80% | −3.1%
Solana @ phone money → 6.8%
Solana @ phone worth → 6.8%
Solana long # → 5× | 151.30 | −3.07%
Still open, at the price of now → +$331.50
Still open, counts on the day it ends @ glass activity → +$0.71
Still open, counts on the day it ends @ glass home → +$0.71 | 2 | −$318.56
Stop → 144.20
Stop here → −$768.71 | −$311.54
Stop · Active → 12
Sunday @ glass activity → 16 | 12
Sunday @ glass home → 16
Sunday ~ @ glass home → −$2.29 | −$53.20
Sunday ~ @ phone activity → −$2.29 | −$53.20 | +$95.80 | +$50.30
Sunday ~, #, # of # won → +$50.30 1 1 | +$95.80 1 1 | −$53.20 0 1
Sunday ~, #, no closed trades → $0.00 | −$2.29
Take half → +$294.70
Take profit → +$587.97
Take profit @ phone trade → 3% | 5% | 8% | 12% | −4.5%
The stop loss on SOL covers # of #. # lower · Liquidation: → 12 30 21.7% | −$677.40
The stop loss on SOL covers # of #. # lower · Liquidation: about −⁠# b → 12 30 21.7% $677.40 $828.78 7%
Held back by the exchange → $2,818.39
Liquidation price after: → 167.15
Minimum margin @ phone margin → $497.13
The exchange would then close this trade near #, before your stop at # @ glass margin → 167.15 144.2
The exchange would then close this trade near #, before your stop at # @ phone margin → 167.8 144.2 | $16.59
The new short can't be opened, so nothing would be closed either: You  → $544.67 $500
The price since then → +$331.50 | −$330.79
The week from ~ was your worst week, # → −$318.56
The whole trade @ glass stories → −$51.48
This also closes your ETH long # now. → 1.9
Close PnL after fee @ glass line → +$85.91
Close PnL after fee @ glass stories → −$49.87
Close PnL after fee @ phone line → +$85.91
Thursday ~ @ glass home → −$62.20
Thursday ~ @ phone activity → −$62.20 | +$106.30
Thursday ~, #, # of # won → +$54.80 1 1 | +$106.30 1 1 | −$62.20 0 1
Thursday ~, #, no closed trades → $0.00
To liquidation from there → 26.0% | 3.8% | 8.9%
To trading → +$73.40
To ~ → −$147.25
Today @ glass activity → −$334.08
Today @ glass home → −$334.08
Today @ phone activity → −$0.36 | −$334.08
Today @ phone home → −$334.08
Today, #, # of # won → −$334.08 0 2
#h volume @ phone coin → $87.4M | $455M
#h volume @ phone home → $455M
#h volume @ glass coin → $87M | $455M
#h volume @ glass done → $913M
#h volume @ glass home → $87M
Trades @ glass home → $1,982.06 | 14.3%
Trades @ glass money → $1,982.06 | 14.3%
Trades and fees, ~ to today → −$320.85
Trades and fees, ~ to ~ → +$504.40
Trades closed @ glass activity → −$293.98 | +$549.50
Trades closed @ glass home → −$293.98
Trading @ asked how → $13,003.34
Trading @ asked my → $13,003.34
Trading @ desk account → $13,003.34
Trading @ desk answer → −$24.35 | −$22.06
Trading @ glass home → $13,003.34
Trading @ glass money → $13,003.34
Trading account @ desk whole → $13,003.34
Trading, can leave now → $7,000.55
Trading: # → $13,003.34
Try #k, # or =#/# · Drag to adjust @ desk a → 2 0.5% 1000 3 | 3189.9
Try #k, # or =#/# · Drag to adjust @ desk ticket → 2 0.5% 1000 3 | 1.2 | 154.33
Tuesday ~ @ asked what → +$83.94 | −$3.89
Tuesday ~ @ glass home → +$36.80
Tuesday ~ @ phone activity → +$36.80 | −$88.10
Tuesday ~ was your best day, # → +$137.80
Tuesday ~, #, # of # won → +$137.80 1 1 | −$88.10 0 1 | +$36.80 1 1
Tuesday ~, #, no closed trades → $0.00
UNI @ column room → 0.3%
UNI @ column worth → 0.3%
UNI @ glass home → 5.8 | 6.125 | −$1.07 | $35.52 | −2.93%
UNI @ glass if → 5.8 | 6.125 | −$1.07 | $35.52 | −2.93%
UNI @ glass money → 5.8 | 6.125 | −$1.07 | $35.52 | −2.93%
UNI @ glass own → 5.8 | 6.125 | −$1.07 | $35.52 | −2.93%
UNI @ glass place → $35.52 | 5.8 | −2.93%
UNI @ glass worth → $35.52 | 0.3%
UNI @ phone home → 0.3% | 2
UNI @ phone money → 0.3% | 2
UNI @ phone place → $35.52 | 5.8 | −2.93%
UNI @ phone worth → 0.3%
USDC moved to your wallet → $60.50
USDC not credited → +$3.20
USDC on its way → +$73.40
USDC withdrawn @ column room → −$147.25
USDC withdrawn @ glass away → −$147.25 | −$88.80 | −$61.50
USDC withdrawn @ glass lines → −$147.25
USDC · Amount → −$147.25 | −$88.80 | −$61.50 | +$2,814.40
Uniswap @ glass home → −2.93% | 1.0×
Until now # → 144.20 | 1% | 2% | 3% | 5% | 8% | 133.70 | 12%
Up to # @ phone pro → 40× | 50,250 | +2.53%
Valid for → 24
Loading chart → 50,250
Wednesday ~ @ asked what → −$2.82 | −$275.89
Wednesday ~ @ glass home → +$85.30
Wednesday ~ @ phone activity → +$85.30 | +$45.80
Wednesday ~, #, # of # won → −$107.20 0 1 | +$45.80 1 1 | +$85.30 1 1
Wednesday ~, #, no closed trades → $0.00
What # could do @ glass exit → $4,539 | $945
What came out @ glass deal → −$279.64 | +$83.94 | −$66.22
What came out @ phone deal → −$279.64
What fits · → $7,432.10 | $500.00 | 1
What happened, newest first @ column room → −$0.52 | +$66.25 | +$68.77 | −$2.00
What is left, at its stop # → 144.20
What it changed in all you have → −$147.25
When ETH falls to # close # of ETH → 3,150, 25%
Win rate, # of # @ phone activity → 57.7% | 25.0%
Win rate, # of # @ phone home → 25.0%
Withdrawals → −$2.00
Without a stop loss → 18
Worst price @ desk a → 3,111.7 | 0.5% | 3,111.7 0.5%
Worst price @ desk ticket → 150.54 | 0.5%
Worst price · Est. fee → 149.78 | $0.63 | 149.78 1%
Worth @ glass if → $1,134.68 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86
Worth @ glass line → $4,466.70 | $875.00
Worth @ glass stories → $3,479.90
Worth @ phone close → $181.55
Worth @ phone line → $4,466.70
XRP @ column room → 0.1%
XRP @ column worth → 0.1%
XRP @ glass home → +2.67% | 6.1 | 2.115 | +$0.34 | $12.90
XRP @ glass if → +2.67% | 6.1 | 2.115 | +$0.34 | $12.90
XRP @ glass money → 6.1 | 2.115 | +$0.34 | $12.90 | +2.67%
XRP @ glass own → +2.67% | 6.1 | 2.115 | +$0.34 | $12.90
XRP @ glass place → $12.90 | 6.1 | +2.67%
XRP @ glass worth → $12.90 | 0.1%
XRP @ phone place → $12.90 | 6.1 | +2.67%
XRP @ phone worth → 0.1%
Year @ glass place → $13,003.34
Year @ glass worth → $13,894.30
You add to your long → 3,127.4 | +2.00%
You can use # @ glass trade → $7,653.44 | $7,910.10 | $100 | $500 | $1,000 | $5,000 | $7,432.10
You can use # @ phone pro → $7,910.10 | $7,432.10
You can use # @ phone swap → $7,432.10
You can use # @ phone trade → $7,432.10
You can use # in trading → $7,432.10
You earn when it falls → 50,250 | +2.53%
You get @ glass swap → $249.85
You get @ phone swap → $183.21
You get about @ glass exit → $925.62
You get about @ glass swap → $236.02
You get about, after fees → $925.62 | $992.00
Minimum received → $183.20
You have # → $13,894.30
You have # in dollars → $12,591.57
You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
You sell: # → 1.2
You took out #. → $208.75
Your # SOL, after your stop at # sells # → 6.25 133.70 6.25 | −$109.38
Your # SOL, from now → 6.25 | +$55.00 | −$136.87
Your BTC trades lost # in all → $346.00
Your BTC trades lost # this month, costs inside → $346.00
Your ETH long has no stop loss. A # fall costs about #. → 5% $297
Your ETH trades made # in all → $137.43
Your ETH trades made # this week, costs inside → $81.12
Your SOL trades made # in all → $278.13
Your stop loss until now @ phone exit → 144.20 | 133.70
Your best trade: ETH long, # → +$137.80
Your buy at # fills on the way. → 2,951.3
Your buy of # SOL at # fills on the way. → 2.35 141.70
Your coins @ asked what → −$143.48 | −$800.10 | −$265.31
Your coins @ glass if → −$144 | +$156
Your futures trades made # before costs. Fees and funding took # of it → $141.52 $72.67 51%
Your last trade: SOL short, # → −$51.48
Your long # → 5× | +$907.80 | −$468.60 | −$629.88
Your long #, after your buy at # → 8× 2,951.3 | −$462.84
Your long #, after your buy at #, then liquidation → 8× 2,951.3 | −$603.84
Your long #, after your sell at # → 8× 3,310.0 | +$1,524.86
Your long #, worth # → 5× $4,539 | +$331.50 | 8× $5,942 | −$330.79
Your long #, ~ @ asked how → 8×
Your long #, ~ @ asked my → 5×
Your long gets smaller → 151.30 | −3.07%
Your long, still open → −$330.79 | +$331.50
Your other coins have no stop loss, worth → $357.73
Your price → 3,200.0
Your stop at # sells # SOL on the way. → 133.70 6.25
Your trades @ asked what → −$1,090.13 | −$3,671.24 | −$1,786.87
Your trades @ glass if → −$1,090 | +$969
Your trades and fees since ~ → −$320.85 | 1
Your trades are worth # times what lies in trading → 0.9
Your trades lost # in the last ~, costs inside → $318.56
Your trades lost # last month, costs inside → $53.20
Your trades lost # this month, costs inside → $320.85
Your trades lost # this week, costs inside → $318.56
Your trades made # this year, costs inside → $66.25
Your usual → $4,379
Your wallet @ glass home → $817.56 | 5.9%
Your wallet @ glass money → $817.56 | 5.9%
Your worst trade last month: ETH long, # → −$53.20
Your worst trade: BTC long, # → −$279.64
a day @ glass home → +$0.50
add → −$30.78
all fees inside → +$80.05 | −$334.08
at # @ asked open → 47,800 | 2,951.3 | 141.70 | 3,310.0
at @ desk holding → 144.20 | 140.25
at @ desk market → 3,010.0
at worst, if it falls # @ glass done → 21.7% | $828.78 | 10.8% | $746.06
at worst, if it falls # @ phone done → 21.7% | −$828.78 | 10.8% | −$746.06
behind your trades → $2,818.39
best → +$138
by its price, at worst → −$828.78 | −$746.06
close # → 25%
close it → $1,239.30 | $742.76
coins in trading → $1,982.06
cross @ phone trade → 1× | 2× | 3× | 5× | 8× | 10× | 20× | 40×
ending not known @ glass activity → +$83.94 | −$279.64 | −$66.22 | −$51.48 | +$137.80 | +$127.30 | +$116.80 | +$106.30 | +$95.80 | +$85.30 | +$74.80 | +$59.30 | +$54.80 | +$50.30 | +$45.80 | +$41.30 | +$36.80 | +$32.30 | −$107.20 | −$98.20 | −$89.20 | −$80.20 | −$71.20 | −$62.20 | −$53.20
ending not known @ glass home → +$83.94 | −$279.64
fell in ~. Median move @ glass markets → +1.8% | $1.46B
gained @ phone money → $404.82
held ~ → +$83.94 | −$51.48
in #h @ glass home → 6.25
in #h @ phone coin → 149.90 | 158.40 | 3,021.9 | 3,161.2
in #h @ phone home → 3,021.9 | 3,161.2
in at # @ asked how → 3,301.5
in at # @ asked my → 140.25
in wallet → $1,202.34
is now → $4,302
isolated @ desk holding → 5
long @ desk market → 1.9 | 8 | −$330.79
long @ glass coin → 5 | 8
long @ glass margin → 5
long @ glass markets → 5
long @ glass place → −$279.64 | +$83.94 | −$53.20 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20
long @ glass trade → 8 | 5
long @ glass trades → 8 | −$330.79 | −42.2% | 5 | +$331.50 | +39.4% | 144.20 | 4.7% | 2,790.6 | 10.8% | 118.40 | 21.7%
long @ phone coin → 5 | 8
long @ phone home → 8
long @ phone place → −$279.64 | +$83.94 | −$53.20 | +$74.80 | +$32.30 | −$62.20 | +$85.30 | +$36.80 | −$71.20 | +$95.80 | +$41.30 | −$80.20 | +$106.30 | +$45.80 | −$89.20 | +$116.80 | +$50.30 | −$98.20 | +$127.30 | +$54.80 | −$107.20 | +$137.80 | +$59.30 | −$116.20
long @ phone pro → 1.9
more @ glass home → 2.6%
more @ glass if → 2.6%
more @ glass own → 2.6%
more @ phone home → 0.3%
more @ phone money → 0.3%
network fee → $1.00 | $146.25
no closed trades @ glass activity → 23 | 24 | 25 | 26 | 27 | 28 | 29 | $0.00 | 30 | 1 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | −$2.29 | 14 | −$64.53 | 15
no closed trades @ glass home → 23 | 24 | 25 | 26 | 27 | 28 | 29 | $0.00 | 30 | 1 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | −$2.29 | 14 | −$64.53 | 15 | +$80.05 | 16 | −$334.08
of @ glass activity → 4 | −$313.40 | 21 | +$503.30
of @ glass home → 2 | −$345.86 | 1 | +$83.94 | −$51.48
of what you trade with → −$118.01
on its way @ glass home → −$147.25 | 4
open trades, fees @ glass activity → −$7.45 | +$1.10
open trades, fees @ glass home → −$7.45
perpetual @ glass coin → 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass done → 50,250 | +2.53%
perpetual @ glass home → 151.30 | −3.07%
perpetual @ phone coin → $151 | 30 | −3.07% | $3,127.4 | +2.00%
perpetual @ phone home → $3,127.4 | +2.00%
put more in, or take some out → $907.80
rose @ phone markets → 0
rose and @ glass markets → 3
short @ glass place → −$51.48 | −$66.22
short @ phone place → −$51.48 | −$66.22
trades → +$0.71
up to # → $5,942.06
what if everything falls # → 10%
won → 3
worst → −$116
worth @ glass trade → $5,942.06 | $4,539.00 | $4,629.90 | $6,060.81
worth @ phone trade → $4,590.00
would have been @ phone money → $800
~ should receive → $146.25
~, ~ to ~, ~, held ~ @ glass deal → −$279.64 | −$66.22
~, ~ to ~, ~, held ~ @ phone deal → −$279.64
~, ~ · Net PnL → +$83.94
Withdrawable @ desk whole → $7,000.55
Loss at worst entry # → 3,143.1 | −$30.40
 @ glass trade → 148.27 | 154.33 | 2,135.58 | 8,542.33 | 1.2 | 3,189.9 | 3189.9
Amount @ glass send → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass shift → 6,543.21 | 1.2
Amount @ glass shift → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass add → 6,543.21 | 1.2
Amount @ glass add → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass people → 6,543.21 | 1.2
`;
// No ETH position remains in calm(). What fits uses its own 1× again. The 3,127.5 ask plus 50 bps, rounded down
// to the tick, gives 3,143.1. At the $500 cap that buys 0.1590 ETH, so margin is $499.75. The previous 8× gave $62.47.
const TRUE_CALM = `
 @ glass alert → 45,225 | 1.2
 @ glass exit → 49,748 | 148.18
 @ glass order → 49,050
 @ glass send → 6,543.21 | 1.2
 @ glass swap → 1.5625
 @ phone coin → $151.30 | $3,127.4
 @ phone exit → 148.18 | 158.76
 @ phone home → $5,648.23
 @ phone own → $5,648.23
 @ phone pin → $5,648
 @ phone there → +$35.00 | $5,683.23 | −$110.00 | $5,538.23 | +$7.92 | $5,656.15 | −$19.08 | $5,629.15
# BTC @ phone pro → 0.00845
# BTC · # @ phone trade → 0.01791 $899.96
# → # SOL → $71.60 0.5 | $139.40 1
# # won @ asked how → 1, 1 | 2, 1
# # won @ asked my → 2, 1 | 1, 1 | 1, 0
# # won @ asked what → 1, 0 | 2, 1
# BTC @ desk whole → 0.00841
# BTC @ glass deal → 0.02
# BTC @ phone deal → 0.02
# BTC already waiting → 0.02 | 0.0697
# BTC at # @ glass stories → 0.01 49,050 | 0.01 50,550
# BTC at # @ phone activity → 0.01 49,050 | 0.01 50,550
# BTC at # @ phone home → 0.01 49,050 | 0.01 50,550
# BTC at # or better → 0.03 49,050
# BTC at # · fee # @ glass deal → 0.01 50,550 $0.23 | 0.01 49,050 $0.22
# BTC at # · fee # @ phone deal → 0.01 50,550 $0.23 | 0.01 49,050 $0.22
# BTC open, # → 0.02 1× | 50,250 | +2.53%
# BTC, # @ glass deal → 0.02 $1,005.00
# BTC, # @ glass exit → 0.02 $1,005 | +$9.00 | +0.9%
# BTC, # @ glass trade → 0.02 $1,005 | +$9.00 | +0.9%
# ETH @ desk a → 1.3534 | $4,232.49
# ETH @ desk shared → 0.428
# ETH @ glass deal → 0.5
# ETH @ phone pro → 0.1358
# ETH at # @ phone activity → 0.5 3,088 | +$17.62 | 0.5 3,050
# ETH at # @ phone home → 0.5 3,088 | +$17.62 | 0.5 3,050
# ETH at # or better · nothing filled → 0.8 3,050.0
# ETH at # · fee # → 0.5 3,050.0 $0.69 | 0.5 3,088.0 $0.69 | +$18.31
# ETH · # @ phone there → 0.2134 $667.41
# ETH · # @ phone trade → 0.159 $497.27
# ETH, # → 0.2134 −$52.61
# SOL → # → 0.6 $90.17
# SOL @ asked how → 0.9
# SOL @ desk ticket → 0.33 | $49.93
# SOL @ glass deal → 12
# SOL @ phone home → 0.9 | $136.08 | −$0.39 | −2.95%
# SOL @ phone own → 0.9 | $136.08 | −$0.39 | −2.95%
# SOL at # @ glass stories → 0.6 150.40
# SOL at # @ phone activity → 0.6 150.4 | 0.5 143.2 | 1 139.4 | 12 152.4 | −$42.42 | 12 149
# SOL at # @ phone home → 0.6 150.4 | 0.5 143.2 | 1 139.4 | 12 152.4 | −$42.42 | 12 149
# SOL at # · fee # → 12 149.00 $0.80 | 12 152.40 $0.82 | −$41.62
# SOL you own @ glass exit → 0.9
# SOL you own @ phone exit → 0.9 | 151.20 | −2.95%
# SOL, # @ phone there → 5.46 −$52.61 | 2.36 −$52.61
# SOL, ~ → 0.9
# USDC @ asked what → 41.5
# USDC @ asked when → 41.5
# USDC @ asked where → 41.5
# USDC available in your wallet → $250.75
# at # @ glass home → 0.01 49,050 | 0.01 50,550 | 12 152.4 | −$42.42 | 0.5 3,088 | +$17.62 | 0.5 3,050
# at # @ glass stories → 0.01 50,550 | −$0.23 | 0.01 49,050 | −$0.22
# away @ glass trade → 3.0% | 100.0% | 99.2%
# below the mark price now → 1.0% | 2% | 3% | 5% | 8% | 12%
# below the price now → 2.0% | 2% | 3% | 5% | 8% | 12%
# can go @ glass add → $4,256.40
# can go @ glass home → $250.75
# can go @ glass money → $250.75
# can go @ glass people → $4,256.40
# can go @ glass send → $4,256.40
# can go @ glass shift → $4,256.40
# can leave now → $4,256.40
# each @ phone activity → −$42.42 | +$17.62
# each @ phone home → −$42.42 | +$17.62
# ended, # won @ phone coin → −$42.42 | +$17.62
# ended, ~ @ glass coin → +$5.71 | +$17.62
# ended, ~ @ glass home → +$5.71
# ended, ~ @ glass markets → +$5.71
# fee @ glass home → $0.22 | $0.23 | $0.80 | $0.69
# fee @ phone activity → $0.22 | $0.23 | $0.80 | $0.69
# fee @ phone home → $0.22 | $0.23 | $0.80 | $0.69 | $5,648
# if it falls # → $100.50 10%
# if it only fills at # @ desk a → −$153.59 3,221.7
# if it only fills at # @ desk ticket → −$1.82 155.87
# if it only fills at # @ desk whole → −$15.17 48,753
# in fees in the last ~ → −$3.29
# in funding in the last ~ → $0.00
# in funding this week → $0.00
# of # filled @ desk orders → 0.01 0.03
# of # filled @ glass order → 0.01 0.03 | −5% | −2% | −1% | +1% | +2% | +5%
# of # won @ glass activity → 21 | 22 | +$17.62 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | $0.00 | 11 | 12 | 13 | −$42.42 | 14 | −$1.10 | 15 | −$0.28
# of # won @ glass home → 23 | 24 | 25 | 26 | 27 | 28 | 29 | $0.00 | 14 | −$1.10 | 15 | −$0.28 | 16 | +$5.55
# of # won @ phone activity → −$42.42 | +$17.62
# of # won @ phone home → −$42.42 | +$17.62
# of everything you have @ glass coin → 2.4% | $136.08 | −$0.39 | −0.29%
# of everything you have @ glass home → 2.4% | $136.08 | −$0.39 | −0.29%
# of everything you have @ glass markets → 2.4% | $136.08 | −$0.39 | −0.29%
# of it can leave now → $4,256.40
# open → +$9.00
# open trade, # together → 1 +$9.00
# opened at # @ desk a → −$89.43 3,127.3
# opened at # @ desk ticket → −$1.06 151.29
# opened at # @ desk whole → −$8.93 50,251
# short @ phone money → $800 | $1,600 | $2,395.60
# to # → 141.07 155.99 | 46,852 51,807 | 2,915.9 3,224.3
# usual @ phone coin → 1.1× | 0.7×
# went out → $41.50
# winning trade, # together → 1 +$9.00
#.~ leave trading now. → $4,256
#h high @ desk a → 3,161.2 | +1% | 3,158.7 | −$47.18
#h high @ desk ticket → 158.40
#h high @ desk whole → 50,990 | +$22.78
#h low @ desk a → 3,021.9 | −5% | 2,971.0 | +$206.99
#h low @ desk ticket → 149.90 | −1% | 149.79 | +$0.44 | −2.5% | 147.52 | +$1.18 | −5% | 143.74 | +$2.43
#h low @ desk whole → 48,620 | −$33.97
, # of equity. Its liquidation price isn’t known right now. → 1.9%
, or press on the chart → 1 | 2 | 3 | 5 | 10 | 25 | 20
, paydays would have added @ phone money → $0
, since you got in → +$44.00 | −$101.00
. Another @ phone money → $4.41
. Only dollars can leave → $136.08
A calm day: none of # moves twice as far as usual @ glass markets → 2
Aave @ glass home → +3.12% | 1.1×
Aave @ glass markets → +3.12%
Alert · SOL rose to # → 149.50
All it costs, fees included → $0.05
All of it now → +$8.55
All of them, fees inside @ phone activity → −$24.80
All of them, fees inside @ phone home → −$24.80
All your places together → $5,648.23
Amount @ glass people → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass stories → −$42.50
Arrives @ glass add → $6,542.21
Arrives @ glass if → $249.00
Arrives @ glass people → $6,542.21
Arrives @ glass send → $6,542.21
Arrives @ glass shift → $6,542.21
Ask @ desk ticket → 151.31
Limit price @ phone trade → +1.1%
At stop loss @ desk a → −$89.43
At stop loss @ desk ticket → −$1.06
At stop loss → −$11.04
At stop loss from now · est. after fees → −$20.65
At stop loss · after fees → −$52.00
Limit price @ phone swap → +1.0% | +1% | +2% | +3% | +5% | −1.0% | −1% | −2% | −3% | −5%
Limit price @ phone close → +1.0% | +1% | +2% | +3% | +5% | −1.0% | −1% | −2% | −3% | −5%
Limit price, a price: # → 152.71
Limit price @ glass order → 2.4%
Limit price, a price: # @ phone swap → 149.69 | 152.71
At stop loss, after fees @ phone pro → −$8.98
Available after @ phone pro → $3,831.45
BTC @ phone pro → 50,254 | 120 | 50,253 | 90 | 50,252 | 60 | 50,251 | 30 | 50,250
ETH @ phone pro → 3,127.8 | 120 | 3,127.7 | 90 | 3,127.6 | 60 | 3,127.5 | 30 | 3,127.4
Est. fee @ phone pro → $0.24
Est. fill @ phone pro → 50,249 | 3,127.3
How much of the most you can use · # @ phone pro → 0% | 10%
It brings, fees included @ phone trade → +$7.54
Leverage @ phone pro → 1 | 1×
Liq. price @ phone pro → 33,793
Liquidation @ phone trade → 302.18
Long # open @ phone pro → 0.02 | 50,250 | +2.53%
Margin @ phone pro → $0.00 | $424.71
Order value @ phone pro → $424.60 | $424.69
Spread # @ phone pro → 50,249 | 40 | 50,248 | 80 | 50,247 | 120 | 50,246 | 160 | 1 | 0.2 | 3,127.3 | 3,127.2 | 3,127.1 | 3,127.0 | 0.1
Stop loss @ desk a → +1% | +2% | +3% | +5% | 3,189.9 | −$89.43
Stop loss @ desk ticket → 154.33 | −$1.06 | +1% | 152.81 | −$0.56
Stop loss @ phone pro → +2.0%
Stop loss price: # → 3,221.2 | 155.84
Stop loss set at # → 152.20
Stop loss @ phone trade → −2.0% | +2.6%
Stop loss covers → 0.00841
Stop loss, a price: # → 3064.9
Available @ desk account → $4,256.40
Available @ desk market → $4,186.40
Available @ desk sure → $4,256.40 | $4,758.61 | $4,081.87 | $4,096.40 | $2,763.12 | $4,031.43
Available @ desk whole → $4,256.40
Available after @ desk a → $21.31
Available after @ desk ticket → $4,206.46
Available after @ desk whole → $3,833.55
Available now # → $4,256.40
Avalanche @ glass home → +2.15% | 0.8×
Avalanche @ glass markets → +2.15%
Average loss @ glass activity → −$42.42
Average loss @ glass home → −$42.42
Average loss @ phone activity → −$42.42
Average loss @ phone home → −$42.42
Average trade @ glass activity → −$12.40
Average trade @ glass home → −$12.40
Average trade @ phone activity → −$12.40
Average trade @ phone home → −$12.40
Average win @ glass activity → +$17.62
Average win @ glass home → +$17.62
Average win @ phone activity → +$17.62
Average win @ phone home → +$17.62
B @ glass activity → +$9.00 | +$4.17
B @ glass home → +$9 | +$4.17
BTC @ glass door → 50,250 | +2.53% | 1
BTC @ phone home → 1
BTC @ phone own → 1
BTC buy at # → 49,050
BTC has no stop loss. # lower: → 10% | −$100.50
BTC long → +$9.00 | $1,005.00
BTC long # @ asked how → 1×
BTC long # @ asked my → 1× | +$9.00
BTC long # @ asked open → 1× | +$9.00
BTC long # @ asked which → 1× | +$9.00
BTC long # @ phone exit → 1× | 50,250 | +2.53%
BTC long, # → $1,005.00 | 1×
BTC long, # so far · BTC long, # so far → +$9.00 +$9.00
BTC trades → −$0.45
BTC · Amount → −$0.22 | −$0.23
BTC · Entry @ desk last → 49,800
BTC · Entry @ desk whole → 49,800
BTC · Filled @ desk last → 0.01
BTC · Filled @ desk orders → 0.01 | 0.03
BTC · Interval → 1
BTC · Margin @ desk a → $499.97
BTC · Margin @ desk whole → $1,005.00
BTC · Market → 1
BTC · Unrealized PnL / ROE → +$9.00 | +0.9%
BTC · Price @ desk last → 49,050
BTC · Price @ desk orders → 49,050
BTC · Rate → +0.0017%
BTC · Size @ desk last → 0.02 | 0.03
BTC · Size @ desk orders → 0.03
BTC · Size @ desk whole → 0.02
BTC · Value @ desk last → $1,005.00
BTC · Value @ desk whole → $1,005.00
Margin in use → $1,005.00
Behind your open positions → $1,005.00
Best and worst @ phone coin → −$42.42 | +$17.62
Bid @ desk a → 3,127.3 | −1% | 3,096.1 | +$37.59 | −2.5% | 3,049.2 | +$101.10
Bid @ desk ticket → 151.29
Bitcoin @ glass home → +2.53% | 0.9×
Bitcoin @ phone markets → 50,250 | +3.81% | +2.5%
Bitcoin long # → 1× | 50,250 | +2.53%
Booked since ~ @ asked how → −$0.45 | −$36.71 | +$17.62
Booked since ~ @ asked what → −$36.71 | +$17.62
Bought → 0.5 | 1
Bought at # → 140.67 | +$9.39
Buy # BTC @ asked open → 0.02
Buy # BTC @ glass home → 0.02 | 49,050 | 2.4%
Buy # BTC @ glass if → 0.02 | 49,050 | 2.4%
Buy # BTC @ glass next → 0.02 | 49,050 | 2.4%
Buy # BTC @ glass order → 0.03
Buy # BTC @ glass own → 0.02 | 49,050 | 2.4%
Buy # BTC @ glass told → 0.02 | 49,050 | 2.4%
Buy # BTC @ phone done → 0.02 | 49,050 | 2.4%
Buy # BTC @ phone home → 0.02 | 49,050 | 2.4%
Buy # BTC @ phone next → 0.02 | 49,050 | 2.4%
Buy # BTC @ phone own → 0.02 | 49,050 | 2.4%
Buy # BTC @ phone told → 0.02 | 49,050 | 2.4%
Buy # BTC at market, at no more than #. It has no stop loss. → 0.0297 50,502
Buy #. Arrows move it, Enter reviews. → 49,050
Buy limit @ desk whole → 49,050 | −$16.78
By its price @ glass deal → −$40.80 | +$19.00
By its price @ phone deal → −$40.80
Can leave now @ glass home → $4,256.40 | $5,397.48
Can leave now @ glass money → $4,256.40 | $5,397.48
Can leave now @ glass place → $4,256 | $0
Can leave now @ phone home → $4,256.40
Can leave now @ phone money → $4,256.40
Can leave now @ phone place → $4,256.40 | $0.00
Chainlink @ glass home → −3.18% | 1.1×
Chainlink @ glass markets → −3.18%
Changed what you have by → −$42.50
Close # of your # BTC long at market, at no less than #. At the price  → 0.01 0.02 49,747 $4.21 1
Close # position at market: BTC long #. At the prices now that makes a → 1 0.02 $7.97 1
Close all of your BTC long, # BTC, at # or better. Nothing closes unti → 0.02 51,000 $23.29 1
Closed → −$42.42
Closed and sold → −$15.96
Closed, whole or in part @ asked how → +$19.00 | −$21.80
Closed, whole or in part @ asked my → −$21.80 | +$19.00 | −$40.80
Closed, whole or in part @ asked what → −$40.80 | −$21.80
Closes → 0.01
Coins @ desk account → $136.08
Coins @ desk whole → $136.08
Coins @ glass home → $136.08 | 2.4%
Coins @ glass money → $136.08 | 2.4%
Coins you sold → +$5.84
Costs covered @ desk whole → 49,850 | $0.00
Cross · # @ desk whole → 1×
Current exits @ desk whole → −$69.23 | −5%
Day @ glass coin → −3.1% | +2.0%
Day @ glass home → −3.1%
Day by day. Enter shows what happened on it · Today, # → +$5.55
Dec @ glass activity → 2 | 3 | 4 | 5 | 6 | $0.00
Dec @ glass home → 2 | 3 | 4 | 5 | 6 | $0.00
Dollars @ asked how → $5,261.40 | $250.75
Dollars @ asked what → $250.75
Dollars @ column room → 97.6%
Dollars @ column worth → 97.6%
Dollars @ glass home → 97.6% | $250.75
Dollars @ glass if → 97.6%
Dollars @ glass money → $250.75
Dollars @ glass own → 97.6%
Dollars @ glass place → $5,261.40 | $250.75
Dollars @ glass worth → $5,512.15 | 97.6%
Dollars @ phone home → 97.6%
Dollars @ phone money → 97.6%
Dollars @ phone people → $250.75
Dollars @ phone place → $5,261.40 | $250.75
Dollars @ phone worth → 97.6%
Dollars in trading @ glass home → $5,261.40
Dollars in trading @ glass if → $5,261.40 | $5,261.11
Dollars in trading @ glass own → $5,261.40
Dollars in trading @ phone home → $5,261.40
Dollars in trading @ phone own → $5,261.40
Dollars in trading then → $5,011.40
Dollars in your wallet @ glass add → $250.75 | $6,792.96
Dollars in your wallet @ glass home → $250.75
Dollars in your wallet @ glass if → $250.75
Dollars in your wallet @ glass money → $250.75
Dollars in your wallet @ glass own → $250.75
Dollars in your wallet @ glass people → $250.75 | $6,792.96
Dollars in your wallet @ glass send → $250.75 | $6,792.96
Dollars in your wallet @ glass shift → $250.75 | $6,792.96
Dollars in your wallet @ phone home → $250.75
Dollars in your wallet @ phone own → $250.75
ETH @ glass home → 1
ETH long #, ending not known @ glass activity → +$17.62
ETH long #, ending not known @ glass home → +$17.62
ETH long, ~ → +$17.62
ETH · Amount → +$18.31 | −$0.69
ETH · Distance → 67.3%
ETH · Interval → 1
ETH · Liquidation → 1,023.1
ETH · Margin @ desk whole → $499.75
ETH · Rate → +0.0017%
Entry #. Arrows move it, Enter reviews. → 49,800
Entry @ desk holding → 49,800 | 0.02
Entry @ desk whole → 49,800 | −$1.00
Equity @ desk market → $5,191.40
Equity @ desk sure → $5,261.40 | $5,261.11 | $5,260.83 | $5,260.99 | $5,260.55
Est. fee → $0.26 | $0.56 | $0.32 | $0.23
Est. round trip @ desk a → $4.93
Est. round trip @ desk ticket → $0.06
Est. PnL → −$62.75
Estimated gain from now, including the exit fee @ phone exit → +$49.67
Estimated loss from now, including the exit fee @ glass exit → −$10.59
Estimated loss from now, including the exit fee @ phone exit → −$10.59
Ethereum @ glass home → +2.00% | 0.7×
Ethereum @ glass if → +2.00% | 0.7×
Ethereum @ glass order → +2.00%
Ethereum @ glass own → +2.00% | 0.7×
Ethereum @ phone home → 3,127.4 | +2.00%
Ethereum @ phone markets → 3,127.4 | +3.81% | +2.0%
Ethereum @ phone own → 3,127.4 | +2.00%
Ethereum never fell # or more from the daily open in the last ~. @ phone trade → 2.0%
Everything you have @ glass home → $5,648.23
Everything you have @ glass money → $5,648.23
Everything you have @ glass own → $5,648.23
Everything you have @ phone home → $5,648 | 23 | $5,648.23
Everything you have @ phone own → $5,648 | 23
Everything you’d have → $5,683.23 | +$35.00 | $5,538.23 | −$110.00 | $5,656.15 | +$7.92 | $5,629.15 | −$19.08
Everything, before fees → −$191 | +$137
Fee @ desk waits → $0.26
Fee @ glass if → $0.28 | $0.26 | $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $1.00
Fee @ glass stories → −$1.00 | $0.07 | $0.22 | $0.23
Fee inside it @ glass lines → $1.00
Fees @ asked how → −$1.38 | −$1.67 | −$1.10 | −$4.67
Fees @ asked my → −$4.67 | −$0.69 | −$1.62 | −$1.38
Fees @ asked what → −$1.67 | −$3.29 | −$0.28 | −$0.45 | $0.00 | −$4.67
Fees @ glass activity → −$4.67
Fees @ glass deal → −$0.45 | −$1.62 | −$1.38
Fees @ glass home → −$4.67
Fees @ phone deal → −$0.45 | −$1.62
For futures → $5,261.40
Free → $4,256.40 | 75.4%
Free to use after → $5,260.82
Friday ~ @ glass home → +$18.31
Friday ~ @ phone home → +$18.31
Friday ~ was your best day, # → +$18.31
Friday ~, #, # of # won → +$18.31 1 1
Friday ~, #, no closed trades → $0.00
From now: → −$2.72
From the mark price now @ phone exit → +5.0% | −1.0%
From the price now @ phone alert → −10.0%
From the price now @ phone exit → −2.0% | +5.0%
From your entry @ glass exit → 49,800 | −$2.04
From your entry @ phone exit → +$58.22 | −$2.04
From your wallet to trading → $250.75
Funding @ asked how → $0.00
Funding @ asked my → $0.00
Funding @ asked what → $0.00
Funding @ desk answer → $0.00
Funding @ glass activity → $0.00
Funding @ glass deal → $0.00
Funding @ glass home → $0.00
Funding @ phone deal → $0.00
Funding, past ~ @ desk holding → $0.00
Funding, past ~ @ desk market → $0.00
Funding, past ~ @ desk whole → $0.00
Highest ever @ glass coin → 211.82 | 4,378.4
Highest ever @ glass home → 211.82
Hyperliquid @ column worth → $5,397.48
Hyperliquid @ glass worth → $5,397.48 | 96%
Hyperliquid @ phone home → $5,397.48 | 96%
Hyperliquid @ phone money → $5,397.48 | 96%
Hyperliquid @ phone worth → $5,397.48
If Bitcoin falls #, you lose # → 10% $177.00 | 6.5% $106.00 | 60% $1,182.00
If Bitcoin rises #, you make # → 5.0% $50.25
If Ethereum falls #, nothing changes for you → 7.3%
If Ethereum rises #, nothing changes for you → 100%
If Solana falls #, you lose # → 14% $19.08 | 20% $27.22
If Solana rises #, you make # → 20% $27.22
If everything falls #, you lose # → 10% $190.61 | 25% $512.52
If everything goes to zero, you lose # → $2,122.08
If it fires, your SOL makes @ glass exit → +$6.59
If it fires, your SOL makes @ phone exit → +$6.59
Est. PnL at take profit → +$16.15
If the stop loss fires, # → −2.0% | −$10.50 | +2.6% | −$39.56
If the stop loss only fills at # → 2,979.9 | −$37.10 | 2,772.0 | −$61.74
If you get in at # → 3,127.5 | −$26.92
If you’re wrong there, → 1%
In a day @ glass exit → −$34.61 | +$28.35 | −$4.69 | +$3.84
In a week @ glass exit → +$3.24 | +$65.53 | +$0.44 | +$8.87
Entry price # @ glass home → 49,800
Entry price # @ glass if → 49,800
Entry price # @ glass own → 49,800
Entry price # @ phone home → 49,800
Entry price # @ phone own → 49,800
Entry price @ glass deal → 49,800 | 149.00 | 3,050.0
Entry price @ glass exit → 49,800
Entry price @ glass stories → 49,800
Entry price @ glass trade → 49,800
In coins. Only dollars can be withdrawn → $136.08
In trading @ asked how → $5,261.40
In trading @ phone coin → 0.9 | $136.08 | −2.95%
In your account at Hyperliquid. Only you can take it out @ phone place → $5,397.48
In your wallet @ asked how → $250.75
In your wallet, coins and dollars @ column worth → $250.75
In your wallet, coins and dollars @ phone worth → $250.75
In ~ @ asked how → −$0.39 | +2.53% | −3.07% | +2.00%
Isolated · # → 1×
It brings @ glass if → +$4.21 | +$23.29
It brings, fees included @ phone close → +$7.97 | +$18.35
It cost so far @ glass exit → −$0.45
It cost so far @ glass trade → −$0.45
It cost you # each. → 140.77
It made → −$42.42
Kept by: Only you → $250.75
Leaves → $250.00
Leverage → 4 | 8 | 1
Limit @ desk sure → 51,000 | 3,200.0 | 8×
Liq. # @ desk a → 6,147.5
Liq. # @ desk ticket → 298.80
Liquidation @ desk sure → 13,569
Litecoin @ glass home → +1.62% | 0.6×
Litecoin @ glass markets → +1.62%
Long @ glass coin → 0.5
Long @ glass home → 1 | $1,005
Long @ glass if → 1× | $1,005
Long @ glass own → 1 | $1,005
Long @ phone coin → 0.5 | +$17.62
Long @ phone home → $1,005
Long @ phone own → $1,005
Long @ phone there → 0.2134
Lost # since ~, past the # limit you set. Closing still works. → $31.45 $25
Margin + fee @ desk a → $4,232.76 | $2.33
Margin + fee @ desk ticket → $49.91 | $0.03
Margin + fee @ desk whole → $422.61 | $0.24
Margin used @ desk account → 19.1%
Margin used @ desk whole → $1,005.00
Mark @ desk ticket → +5% | 151.30
Mark @ desk whole → 50,250 | +5% | +$7.99
Median move → +3.8%
Monday ~ @ glass home → −$1.10
Monday ~ @ phone activity → −$1.10
Monday ~ @ phone home → −$1.10
Monday ~, #, no closed trades → $0.00 | −$1.10
Month @ phone home → 6
Month @ phone markets → 8
No take profit @ glass home → +$9.00 | +0.9%
No take profit @ glass if → $503 | +$4.21
No take profit @ glass own → +$9.00 | +0.9%
No take profit @ phone home → +$9.00 | +0.9%
No take profit @ phone own → +$9.00 | +0.9%
Nov @ glass activity → 17 | 18 | 19 | −$0.69 | 20 | +$18.31
Nov @ glass home → 17 | 18 | 19 | −$0.69 | 20 | +$18.31 | 21 | 22 | +$17.62
Now @ desk a → $4,256.40
Now @ desk ticket → $4,256.40
Now @ desk whole → $4,256.40
Now @ glass stories → 50,250
Of everything you have → 2.4%
Only you → $250.75 | 4%
Only you have the key @ glass home → $250.75
Only you have the key @ glass money → $250.75
Only you hold it → $250.75
Stop loss, a price: # @ phone pro → 3189.9
Unrealized PnL @ desk account → +$9.00
Unrealized PnL @ desk market → −$61.00
Unrealized PnL @ desk whole → +$9.00
Open on the desk @ glass coin → 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass done → 48,620 50,990
Open on the desk @ glass home → 149.90 158.40
Open on the desk @ glass order → 3,021.9 3,161.2 | 48,620 50,990
Open orders → 1
Open since ~, ~ → +$8.55
Open positions @ glass home → +$9.00
Open positions @ glass if → +$9.00
Open positions @ glass own → +$9.00
Open positions @ phone home → +$9.00
Open positions @ phone own → +$9.00
Exit price @ glass deal → 152.40 | 3,088.0
Positions → 1
Price change · # at # estimated # → −5% 47,738, −$69.23
Price change · # at #, estimated # @ desk a → −5% 2,971.0 +$206.99
Price change · # at #, estimated # @ desk ticket → −5% 143.74 +$2.43
Price now @ glass if → 50,249 | 3,127.5 | 50,251 | 151.21 | 2,973.8
Price of one → 152.71
Est. fill @ phone close → 50,249
Profit factor @ glass activity → 0.42
Profit factor @ glass home → 0.42
Profit factor @ phone activity → 0.42
Profit factor @ phone home → 0.42
Result → −$28.26
SOL @ glass home → 0
SOL @ glass place → $136.08
SOL @ phone place → $136.08
SOL bought # at #, ~, ~ → 0.5 143.2
SOL cost you most: # → −$36.71
SOL short #, ending not known → −$42.42
SOL short, ~ → −$42.42
SOL sold → +$5.88
SOL trades → −$36.71
SOL · Amount → +$5.88 | −$41.62 | −$0.80
SOL · At stop → −$10.52
SOL · Distance → 97.5%
SOL · Interval → 1
SOL · Liquidation @ desk a → 3.78
SOL · Liquidation @ desk whole → 3.78
SOL · Margin @ desk a → $498.76
SOL · Margin @ desk whole → $498.76
SOL · Rate → −0.0021%
SOL · Size @ desk whole → 3.28
SOL · Value @ desk whole → $496.30
Saturday ~, #, no closed trades → $0.00
Sell if the mark price falls to → 2% | 3% | 5% | 8% | 12%
Sending from trading costs # and takes ~ → $1.00 | 1.2
Set your leverage in ETH to #, cross margin. Buy # ETH with # orders b → 4× 0.3026 3 2,900 3,050 2,800 | 1 | 3,050.0 | 0.0984
Short @ glass coin → 12
Short @ glass home → 12
Short @ glass markets → 12
Short @ phone coin → 12 | −$42.42
Since then → +$9.39
Size @ desk holding → 0.02
Size @ glass if → 0.01 | 0.02 | 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
Size step @ desk whole → $422.61
Solana @ asked how → $136.08
Solana @ column room → 2.4%
Solana @ column worth → 2.4%
Solana @ glass home → −3.07% | 1.1× | 0.9 | 151.20 | −$0.39 | $136.08 | −2.95%
Solana @ glass if → −3.07% | 1.1× | 0.9 | 151.20 | −$0.39 | $136.08 | −2.95%
Solana @ glass money → 0.9 | 151.20 | −$0.39 | $136.08 | −2.95%
Solana @ glass own → −3.07% | 1.1× | 0.9 | 151.20 | −$0.39 | $136.08 | −2.95%
Solana @ glass place → 0.9 | $136.08 | −0.29%
Solana @ glass worth → $136.08 | 2.4%
Solana @ phone home → 151.30 | −3.07% | 2.4%
Solana @ phone markets → 151.30 | +3.80% | −3.1%
Solana @ phone money → 2.4%
Solana @ phone place → 0.9 | $136.08 | −2.95%
Solana @ phone worth → 2.4%
Solana never fell # or more from the daily open in the last ~. → 14.1%
Solana never rose # or more from the daily open in the last ~. @ phone there → 5.8%
Sold → 0.6
Spread # · Slippage # · Both fees # @ desk a → $0.27 $0.00 $4.66
Spread # · Slippage # · Both fees # @ desk ticket → $0.01 $0.00 $0.05
Still open, at the price of now → +$9.00
Still open, counts on the day it ends @ glass activity → +$9.00
Still open, counts on the day it ends @ glass home → +$9.00
Stop here → −$58.97
Sunday ~, #, no closed trades → $0.00
Take half → +$21.64
Take profit → +$42.97
Take profit @ phone trade → 3% | 5% | 8% | 12%
Take profit price: # → 1.2
The price since then → +$9.00
The week → 16
The week from ~ was your worst week, # → −$42.42
This also closes your BTC long # now. → 0.02
Thursday ~ @ glass home → −$42.42 | −$0.69
Thursday ~ @ phone home → −$42.42 | −$0.69
Thursday ~, #, # of # won → −$42.42 0 1
Thursday ~, #, no closed trades → −$0.69 | $0.00
To ~ → −$42.50
Today @ glass activity → +$5.55
Today @ glass home → +$5.55
Today @ phone activity → +$5.55
Today @ phone home → +$5.55
Today, #, no closed trades → +$5.55
#h volume @ phone coin → $87.4M | $455M
#h volume @ glass coin → $87M | $455M
#h volume @ glass done → $913M
#h volume @ glass home → $87M
#h volume @ glass order → $455M | $913M
Trades @ glass home → $1,005.00 | 17.8%
Trades @ glass money → $1,005.00 | 17.8%
Trades and fees, ~ to today → −$20.63
Trading @ asked how → $5,397.48
Trading @ asked my → $5,397.48
Trading @ desk account → $5,397.48
Trading @ desk answer → −$2.29 | −$0.67
Trading @ glass home → $5,397.48
Trading @ glass money → $5,397.48
Trading, can leave now → $4,256.40
Trading: # → $5,397.48
Try #k, # or =#/# · Drag to adjust @ desk a → 2 0.5% 1000 3 | 3189.9
Try #k, # or =#/# · Drag to adjust @ desk ticket → 2 0.5% 1000 3 | 1.2 | 154.33
Tuesday ~ @ asked what → −$0.23
Tuesday ~, #, no closed trades → $0.00
USDC withdrawn @ glass lines → −$42.50
USDC · Amount → −$42.50
Uniswap @ glass home → −2.93% | 1.0×
Valid for → 25
Loading chart → 3,127.4 | 81.40 | 2.115 | 21.35 | 14.62 | 148.70 | 6.125
Waiting for the network’s fee → $250.75
Wednesday ~ @ asked what → −$0.22
Wednesday ~, #, no closed trades → $0.00
What # could do @ glass exit → $1,005 | $136
What came out @ glass deal → −$42.42 | +$17.62
What came out @ phone deal → −$42.42
What fits · → $4,256.40 | $500.00 | 1
What happened, newest first @ column room → $0.00
What it changed in all you have → −$42.50
What its price made you, after this fee → +$5.77
Spot PnL after fees → +$5.71
With this order @ desk a → +$206.99 | −5%
With this order @ desk ticket → +$2.43 | −5%
Withdrawn → −$42.50
Without a stop loss you can lose about # if it falls #. A stop loss  → $100.50 10%
Without a stop loss you can lose all of it: #. We watch the price for → $136.08
Worst price @ desk a → 3,111.7 | 0.5% | 3,111.7 0.5%
Worst price @ desk ticket → 150.54 | 0.5%
Worst price @ phone pro → 49,998 | 3,111.7 | 49,998 0.5% | 3,111.7 0.5%
Worst price · Est. fee → 49,747 | $0.28 | 3,143.1 | $0.39 | 50,502 | $0.83 | 3,143.1 0.5% | 50,502 0.5% | 49,747 1%
Worth @ glass if → $502.49 | $1,020.00 | $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86
Worth @ phone close → $1,004.98 | $1,015.06
XRP @ glass home → +2.67%
Year @ glass place → $5,397.48
Year @ glass worth → $5,648.23
Yesterday @ glass home → −$0.28
Yesterday @ phone activity → −$0.28
Yesterday @ phone home → −$0.28
Yesterday, #, no closed trades → −$0.28
You can use # @ glass trade → $4,256.40 | $100 | $500 | $1,000 | $5,000 | $4,550.70
You can use # @ phone pro → $4,256.40
You can use # @ phone swap → $4,256.40
You can use # @ phone trade → $4,256.40 | $4,550.70
You can spend → $0.00
You can spend # → $0.00
You can use # in trading → $4,256.40
You earn when it falls → 151.30 | −3.07%
You get @ glass swap → $249.85
You get @ phone swap → $183.21
You get about @ glass exit → $133.29
You get about @ glass swap → $236.02
You get about, after fees → $133.29 | $142.85
Minimum received → $183.20
You lost # today. Your own limit is #. @ phone pro → $31.45 $25
Your entry → 49,800
You got, after the fee → $90.17
You have # → $5,648.23
You have # SOL → 0.9
Available to sell: # SOL. → 0.9
You have # in dollars → $5,512.15
You lost # today. Your own limit is #. → $31.45 $25
You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
Needs ETH on Base Sepolia for the network fee → $250.75
You own # SOL, worth # → 0.9 $136.08
You own @ asked will → $136.08
You sell: # → 1.2
You would have → $5,647.94
Your # SOL → 0.9 | +$27.22 | −$19.08 | −$27.22
Your # SOL, from now → 0.9 | +$7.92 | −$19.08
Your # SOL, since ~ → 0.9 | +$9.39
Your BTC long has cost you # so far → $0.45
Your BTC long has no stop loss. A # fall costs about #. → 5% $77
Your BTC position went from long # to long #. → 0.17 0.02
Your BTC trades lost # this month, costs inside → $0.45
Your BTC trades made # in all → $8.55
Your ETH trades made # in all → $17.62
Your SOL trades lost # in all → $36.71
Your best trade this month: SOL short, # → −$42.42
Your best trade: ETH long, # → +$17.62
Your buy at # fills on the way. → 49,050
Your coins @ asked what → −$13.61 | −$136.08 | −$34.02
Your coins @ glass if → −$14 | +$16
Your coins have no stop loss, worth → $136.08
Your last trade: SOL short, # → −$42.42
Your long # → 1× | +$50.25
Your long #, after your buy at # → 1× 49,050 | −$177.00 | −$106.00 | −$1,182.00
Your long #, worth # → 1× $1,005 | +$9.00
Your long, still open → +$9.00
Your trades @ asked what → −$177.00 | −$1,986.00 | −$478.50
Your trades @ glass if → −$177 | +$121
Your trades and fees since ~ → −$20.63 | 1
Your trades are worth # times what lies in trading → 0.2
Your trades lost # on Monday, costs inside → $1.10
Your trades lost # this month, costs inside → $38.25
Your trades lost # this year, costs inside → $20.63
Your trades lost # yesterday, costs inside → $0.28
Your trades made # in the last ~, costs inside → $4.17
Your trades made # last month, costs inside → $17.62
Your trades made # this week, costs inside → $4.17
Your wallet @ asked how → $250.75
Your wallet @ asked my → $250.75
Your wallet @ glass add → $250.75
Your wallet @ glass home → $250.75 | 4.4%
Your wallet @ glass money → $250.75 | 4.4%
Your wallet @ glass people → $250.75
Your wallet @ glass send → $250.75
Your wallet @ glass shift → $250.75
Your wallet, can leave now → $0.00
Your wallet: # → $250.75
Your worst trade last month: ETH long, # → +$17.62
Your worst trade: SOL short, # → −$42.42
a day @ glass home → +$0.50
add → −$43.00
all # BTC → 0.02
all fees inside → +$18.31 | −$42.42
all of # can go → $136.08
at # @ asked my → 140.67
at # @ asked open → 49,050
at @ desk holding → 49,800
at @ glass home → 150.4 | +$5.88 | 143.2 | $71.60 | 139.4 | $139.40
behind your trades → $250.75
bought at → 140.67 | +$9.39
close it → $1,005.00
closed → $1.00
coins in trading → $1,005.00
coins, open trades, fees → +$4.17
cross @ desk holding → 1
ending not known @ glass activity → +$17.62 | −$42.42
ending not known @ glass home → +$17.62 | −$42.42
fell in ~. Median move @ glass markets → +2.0% | $1.46B
if it falls # @ glass done → 10% | $100.50
if it falls # @ phone done → 10% | −$100.50
in #h @ glass coin → 0.9
in #h @ glass home → 0.9
in #h @ glass markets → 0.9
in #h @ phone coin → 149.90 | 158.40 | 3,021.9 | 3,161.2
in trading → $136.08
isolated @ phone trade → 1× | 2× | 3× | 5× | 10× | 20×
long @ desk market → 0.02 | 1 | +$9.00
long @ desk whole → 0.02 | 1 | +$9.00
long @ glass exit → 1
long @ glass place → +$17.62
long @ glass trade → 1
long @ glass trades → 1 | +$9.00 | +0.9%
long @ phone place → +$17.62
long @ phone pro → 0.02
lost @ phone money → $24.80
no closed trades @ glass activity → 30 | 1 | 7 | 8 | 9 | 10 | −$42.42
no closed trades @ glass home → 30 | 1 | 7 | 8 | 9 | 10 | −$42.42 | 11 | 12 | 13
now → $5,648.23
of @ desk whole → 0.02841
of @ glass activity → 2 | −$24.80
of @ glass home → 1 | −$42.42 | +$17.62
of what you trade with → −$52.61
on the SOL you sold, fees inside → −$42.42
only you hold it → $250.75 | 4%
open trades, fees @ glass home → −$1.54
perpetual @ glass coin → 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass done → 50,250 | +2.53%
perpetual @ glass home → 151.30 | −3.07%
perpetual @ glass order → 3,127.4 | +2.00% | 50,250 | +2.53%
perpetual @ phone coin → $151 | 30 | −3.07% | $3,127.4 | +2.00%
rose @ phone markets → 0
rose and @ glass markets → 1
short @ glass place → −$42.42
short @ phone place → −$42.42
sold → +$5.71
trade → +$9.00
up to # → $1,005.00
worth @ glass trade → $1,005.00
worth @ phone trade → $1,005.00
would have been @ phone money → $800
you can lose about # if it falls # → $100.50 10%
~ received # → $41.50
~ was your best month, # → +$17.62
~, ~ to ~, held ~ → −$42.42
~, ~ to ~, ~, held ~ @ glass deal → +$17.62
Trading account @ desk whole → $5,397.48
Withdrawable @ desk whole → $4,256.40
# at worst entry # @ desk a → −$110.53 3,111.7
# at worst entry # @ desk ticket → −$1.31 150.54
Loss at worst entry # → 3,143.1 | −$30.40
 @ glass trade → 148.27 | 154.33 | 2,135.58 | 8,542.33 | 1.2 | 3,189.9 | 3189.9
Stop loss price: # @ glass trade → 3,221.2 | 155.84 | 158.96 | 3,285.6
Limit price @ glass trade → $1235 | 10 | 20 | 7 | 1 | 25
Amount @ glass send → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass shift → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Amount @ glass add → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass shift → 6,543.21 | 1.2
 @ glass add → 6,543.21 | 1.2
 @ glass people → 6,543.21 | 1.2
`;
const TRUE_EMPTY = `
Available in trading now: #. → $0
 @ glass alert → 45,225 | 1.2
 @ glass money → 1.2
 @ glass send → 6,543.21 | 1.2
 @ glass swap → 1.5625
 @ phone coin → $151.30 | $3,127.4
 @ phone home → $0.00
 @ phone own → $0.00
 @ phone pin → $0
 @ phone there → +3.5% | −6.7% | +5.8% | −7.3% | −14.1%
 · High @ desk orders → 50,602 | 49,094 | 50,250
 · Low @ desk orders → 47,687 | 45,175 | 42,662 | 50,250 | 49,044 | 46,682 | 44,170 | 41,657
# BTC @ desk whole → 0.00023
# BTC @ phone pro → 0.00023
# BTC · # @ phone trade → 0.01791 $899.96
# ETH @ phone pro → 0.0038
# ETH · # @ phone trade → 0.159 $497.27
# USDC available in your wallet → $0.00
# away @ glass trade → 3.0% | 100.0% | 99.2% | 2.0%
# can go @ glass add → $0.00
# can go @ glass money → $0.00
# can go @ glass people → $0.00
# can go @ glass send → $0.00
# can go @ glass shift → $0.00
# can leave now → $0.00
# for # of Bitcoin → $0.05 $100
# free → $0.00
# if it only fills at # @ desk whole → −$0.42 48,753
# in funding in the last ~ → $0.00
# in funding this week → $0.00
# of it can leave now → $0.00
# open → $0.00
# opened at # @ desk whole → −$0.25 50,251
# to # → 141.07 155.99 | 46,852 51,807 | 2,915.9 3,224.3
# usual @ phone coin → 1.1× | 0.7×
#d @ desk funding → $0.00
#d @ desk history → $0.00
#h high @ desk a → 3,161.2
#h high @ desk ticket → 158.40
#h high @ desk whole → 50,990 | +1% | 50,753 | +$0.10
#h low @ desk a → 3,021.9
#h low @ desk ticket → 149.90
#h low @ desk whole → 48,620
, or press on the chart → 1 | 2 | 3 | 5 | 10 | 25 | 20 | 40
A calm day: none of # moves twice as far as usual @ glass markets → 2
Aave @ glass home → +3.12% | 1.1×
Aave @ glass markets → +3.12%
After reserve → $0.00
Alert · SOL rose to # → 149.50
All it costs, fees included → $0.05
All your places together → $0.00
Amount @ glass people → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
Arrives @ glass add → $6,542.21
Arrives @ glass if → $249.00
Arrives @ glass people → $6,542.21
Arrives @ glass send → $6,542.21
Arrives @ glass shift → $6,542.21
Ask @ desk ticket → 151.31
Ask @ desk whole → 50,251
Limit price @ phone trade → +1.1%
At stop loss → −$0.25
At market, at least # → 49,998
Limit price @ phone swap → +1.0% | +1% | +2% | +3% | +5% | −1.0% | −1% | −2% | −3% | −5%
Limit price @ phone close → +1.0% | +1% | +2% | +3% | +5% | −1.0% | −1% | −2% | −3% | −5%
Limit price, a price: # → 152.71
Limit price, a price: # @ phone swap → 149.69 | 152.71
At stop loss, after fees @ phone pro → −$0.25 | −$0.26
At take profit, # → −4.5% | +$39.31
Available after @ phone pro → −$11.57 | −$11.90
B @ glass home → 50,250
BTC @ phone pro → 50,254 | 120 | 50,253 | 90 | 50,252 | 60 | 50,251 | 30 | 50,250
Bitcoin never rose # or more from the daily open in the last ~. @ phone there → 3.5%
Bitcoin never rose # or more from the daily open in the last ~. @ phone trade → 1.9%
ETH @ phone pro → 3,127.8 | 120 | 3,127.7 | 90 | 3,127.6 | 60 | 3,127.5 | 30 | 3,127.4
Est. fee @ phone pro → $0.01
Est. fill @ phone pro → 50,249 | 3,127.3
Ethereum never fell # or more from the daily open in the last ~. @ phone trade → 2.0%
How much of the most you can use · # @ phone pro → 0%
Leverage @ phone pro → 1×
Margin @ phone pro → $11.56 | $11.89
Order value @ phone pro → $11.56 | $11.88
Spread # @ phone pro → 50,249 | 40 | 50,248 | 80 | 50,247 | 120 | 50,246 | 160 | 1 | 0.2 | 3,127.3 | 3,127.2 | 3,127.1 | 3,127.0 | 0.1
Stop loss @ desk a → +1% | +2% | +3% | +5% | 3,189.9
Stop loss @ desk ticket → 154.33
Stop loss @ phone pro → +2.0%
Stop loss @ phone trade → −0.2% | +1.9% | +2.6%
Stop loss price: # → 3,221.2 | 51,758 | 155.84
Stop loss # away → 1% | 2% | 5% | 10%
Stop loss @ desk whole → 49,245 | −$0.25
Stop loss, a price: # → 3122.7
Available @ desk a → $0.00
Available @ desk account → $0.00
Available @ desk ticket → $0.00
Available @ desk whole → $0.00
Available after @ desk whole → −$11.57
Available now # → $0.00
Avalanche @ glass home → +2.15% | 0.8×
Avalanche @ glass markets → +2.15%
BTC @ glass door → 50,250 | +2.53%
BTC · Change → +2.53%
BTC · Interval → 1
BTC · Rate → +0.0017%
Bid @ desk a → 3,127.3
Bid @ desk ticket → 151.29
Bid @ desk whole → 50,249 | −1% | 49,748 | −$0.13
Bitcoin @ glass home → +2.53% | 0.9×
Bitcoin @ phone markets → 50,250 | +3.81% | +2.5%
Bitcoin @ phone own → 50,250 | +2.53%
Bitcoin never fell # or more from the daily open in the last ~. → 6.7%
Can leave now @ glass place → $0
Can leave now @ phone home → $0.00
Can leave now @ phone money → $0.00
Can leave now @ phone place → $0.00
Chainlink @ glass home → −3.18% | 1.1×
Chainlink @ glass markets → −3.18%
Cross · # @ desk whole → 1×
Day @ glass coin → −3.1% | +2.0%
Day @ glass home → +2.5%
Dec @ glass activity → 15
Dec @ glass home → 15 | 16 | 17 | 18 | 19 | 20 | $0.00
Dollars in your wallet @ glass add → $0.00 | $6,542.21
Dollars in your wallet @ glass money → $0.00
Dollars in your wallet @ glass people → $0.00 | $6,542.21
Dollars in your wallet @ glass send → $0.00 | $6,542.21
Dollars in your wallet @ glass shift → $0.00 | $6,542.21
ETH · Change → +2.00%
ETH · Interval → 1
ETH · Rate → +0.0017%
Equity # @ desk whole → −$0.01
Estimated loss on # of Bitcoin → $100
Ethereum @ glass home → +2.00% | 0.7×
Ethereum @ glass if → +2.00% | 0.7×
Ethereum @ glass order → +2.00%
Ethereum @ glass own → +2.00% | 0.7×
Ethereum @ phone home → 3,127.4 | +2.00%
Ethereum @ phone markets → 3,127.4 | +3.81% | +2.0%
Ethereum @ phone own → 3,127.4 | +2.00%
Everything you have @ glass home → $0.00
Everything you have @ glass if → $0.00
Everything you have @ glass money → $0.00
Everything you have @ glass own → $0.00
Everything you have @ phone home → $0 | 00
Everything you have @ phone own → $0 | 00
Everything, before fees → $0
Fee @ glass if → $0.39 | $0.32 | $0.83 | $0.14 | $0.23 | $1.00
Fees @ asked how → $0.00
Fees @ asked my → $0.00
Fees @ asked what → $0.00
Fees @ column worth → $0.00
Fees @ desk answer → $0.00
Fees @ glass activity → $0.00
Fees @ glass home → $0.00
Fees @ phone worth → $0.00
From the price now @ phone alert → −10.0%
From your wallet to trading → $0.00
Funding @ asked how → $0.00
Funding @ asked my → $0.00
Funding @ asked what → $0.00
Funding @ column worth → $0.00
Funding @ desk answer → $0.00
Funding @ glass activity → $0.00
Funding @ glass home → $0.00
Funding @ phone worth → $0.00
Highest ever @ glass coin → 211.82 | 4,378.4
Highest ever @ glass home → 70,350
Hyperliquid @ column worth → $0.00
Hyperliquid @ glass worth → $0.00 | 0%
Hyperliquid @ phone home → $0.00 | 0%
Hyperliquid @ phone money → $0.00 | 0%
Hyperliquid @ phone worth → $0.00
If Bitcoin falls #, nothing changes for you → 10% | 6.5% | 60%
If Bitcoin rises #, nothing changes for you → 5.0%
If Ethereum falls #, nothing changes for you → 7.3%
If Ethereum rises #, nothing changes for you → 100%
If Solana falls #, nothing changes for you → 14% | 20%
If Solana rises #, nothing changes for you → 20%
If everything falls #, you make # → 10% $0.00 | 25% $0.00
If everything goes to zero, you make # → $0.00
If the stop loss fires, # → −0.2% | −$1.31 | +1.9% | −$18.04 | +2.6% | −$39.56
If the stop loss only fills at # → 2,979.9 | −$37.10 | 2,772.0 | −$61.74
If you get in at # → 3,127.5 | −$26.92
In the last ~ → $0.00
In your account at Hyperliquid. Only you can take it out @ glass home → $0.00
In your account at Hyperliquid. Only you can take it out @ glass money → $0.00
In your account at Hyperliquid. Only you can take it out @ phone place → $0.00
In your wallet, coins and dollars @ column worth → $0.00
In your wallet, coins and dollars @ phone worth → $0.00
In ~ @ asked how → +2.53% | −3.07% | +2.00%
Isolated · # → 1×
It is → $0.00
It was @ column worth → $0.00
It was @ phone worth → $0.00
Jan → 2 | 3
Kept by: Only you → $0.00
Leaves → $250.00
Leverage → 4 | 8
Litecoin @ glass home → +1.62% | 0.6×
Litecoin @ glass markets → +1.62%
Stop loss, a price: # @ phone pro → 3189.9
Up to # @ phone pro → 40× | 50,250 | +2.53% | 25× | 3,127.4 | +2.00%
Worst price @ phone pro → 49,998 | 3,111.7 | 49,998 0.5% | 3,111.7 0.5%
You can spend → $0.00
You need # more in your trading account for this size. @ phone pro → $11.51 | $11.84
You can spend # → $0.00
Your trades and fees since ~ → $0.00
Margin + fee @ desk whole → $11.56 | $0.01
Margin used @ desk account → $0.00
Margin used @ desk whole → $0.00
Mark @ desk a → 3,127.4
Mark @ desk ticket → 151.30
Mark @ desk whole → 50,250 | +5%
Median move → +3.8%
Month @ phone home → 6
Month @ phone markets → 8
Now @ desk whole → $0.00
Only you → $0.00 | 0%
Only you have the key @ glass home → $0.00
Only you have the key @ glass money → $0.00
Only you hold it → $0.00
Unrealized PnL @ desk account → $0.00
Unrealized PnL @ desk whole → $0.00
Open on the desk @ glass coin → 149.90 158.40 | 3,021.9 3,161.2
Open on the desk @ glass done → 48,620 50,990
Open on the desk @ glass home → 48,620 50,990
Open on the desk @ glass order → 3,021.9 3,161.2 | 48,620 50,990
Open orders → 0
Positions → 0
Price change · # at # estimated # → −5% 47,738, −$0.25
Price now @ glass if → 3,127.5 | 50,251 | 151.21 | 2,973.8
Price of one → 152.71
SOL @ glass home → 151.20 | −3.07%
SOL @ glass if → 151.20 | −3.07%
SOL @ glass money → 151.20 | −3.07%
SOL @ glass own → 151.20 | −3.07%
SOL @ phone home → 151.30 | −3.07%
SOL @ phone own → 151.30 | −3.07%
SOL · Change → −3.07%
SOL · Interval → 1
SOL · Rate → −0.0021%
Send USDC on Base Sepolia to → 1717 | 17
Size @ glass if → 0.2227 | 0.4 | 0.0297 | 1.974 | 0.3026
Size step @ desk whole → $11.56
Solana @ glass activity → 151.20 | −2.95%
Solana @ glass home → −3.07% | 1.1× | 151.20 | −2.95%
Solana @ glass if → −3.07% | 1.1×
Solana @ glass own → −3.07% | 1.1×
Solana @ phone home → 151.30 | −3.07%
Solana @ phone markets → 151.30 | +3.80% | −3.1%
Solana @ phone own → 151.30 | −3.07%
Solana never fell # or more from the daily open in the last ~. → 14.1%
Solana never rose # or more from the daily open in the last ~. @ phone there → 5.8%
Take profit @ phone trade → 0.15% | −4.5% | 3% | 5% | 8% | 12%
Take profit price: # → 1.2
The week → 14
Today @ glass activity → 17 | 18 | 19 | 20 | $0.00
Today, #, no closed trades → $0.00
#h volume @ phone coin → $87.4M | $455M
#h volume @ glass coin → $87M | $455M
#h volume @ glass done → $913M
#h volume @ glass home → $913M
#h volume @ glass order → $455M | $913M
Trades closed @ glass activity → $0.00
Trades closed @ glass home → $0.00
Trading @ asked how → $0.00
Trading @ asked my → $0.00
Trading @ desk account → $0.00
Trading @ glass money → $0.00
Trades and fees today → $0.00
Trading, can leave now → $0.00
Trading: # → $0.00
Try #k, # or =#/# · Drag to adjust @ desk a → 2 0.5% 1000 3 | 3189.9
Try #k, # or =#/# · Drag to adjust @ desk ticket → 2 0.5% 1000 3 | 1.2 | 154.33
Try exit · net → +5% | 52,763 | +$0.56 | +2.5% | 51,506 | +$0.27
Uniswap @ glass home → −2.93% | 1.0×
Loading chart → 50,250 | 3,127.4 | 151.30 | $10.64 | 2.115 | 21.35 | 14.62 | 148.70 | 6.125
What happened, newest first @ column room → $0.00
What you do shows up here. → $0
With this order @ desk whole → −$0.25 | −5%
Withdrawable → $0.00
Worth @ glass if → $696.49 | $1,280.00 | $1,492.45 | $298.49 | $899.86
XRP @ glass home → +2.67%
Year @ glass place → $0.00
Year @ glass worth → $0.00
You can use # @ glass trade → $0.00 | $100 | $500 | $1,000 | $5,000
You can use # @ phone swap → $0.00
You can use # in trading → $0.00
You earn when it falls → 50,250 | +2.53% | 151.30 | −3.07%
You get @ glass swap → $249.85
You get @ phone swap → $183.21
Minimum received → $183.20
You have # → $0.00
You have # SOL → 0
Available to sell: # SOL. → 0
You have # in dollars → $0.00
You have now → $0.00
You made # since ~ → $0.00
You need # more in your trading account for this size. @ desk sure → $175.38 | $160.32 | $300.81 | $225.19 | $1,500.74
You need # more in your trading account for this size. @ desk whole → $11.63
You need # more in your trading account for this size. @ glass if → $175.38 | $160.32 | $300.81 | $225.19 | $1,500.74
You need # more in your trading account for this size. @ phone trade → $500.03 | $179.59 | $1,467.64
You paid in ~ → $0.00
You sell: # → 1.2
Your coins @ asked what → $0.00
Your coins @ column worth → $0.00
Your coins @ glass if → $0
Your coins @ phone worth → $0.00
Your open trades → $0.00
Your price → 3,200.0
Your trades @ column worth → $0.00
Your trades @ glass if → $0
Your trades @ phone worth → $0.00
Your trades made # in the last ~, costs inside → $0.00
Your trades made # on Monday, costs inside → $0.00
Your trades made # this month, costs inside → $0.00
Your trades made # this week, costs inside → $0.00
Your trades made # this year, costs inside → $0.00
Your trades made # yesterday, costs inside → $0.00
Your trading account, in ~ → $0.00
Your wallet @ asked how → $0.00
Your wallet @ asked my → $0.00
Your wallet @ glass add → $0.00
Your wallet @ glass people → $0.00
Your wallet @ glass send → $0.00
Your wallet @ glass shift → $0.00
Your wallet, can leave now → $0.00
Your wallet: # → $0.00
Your wallet on Base Sepolia is listed from ~ on. → $0
at the end → $0.00
can leave now → $0
cross @ phone trade → 1× | 2× | 3× | 5× | 10× | 20× | 40×
fell in ~. Median move @ glass markets → +2.0% | $1.46B
from → $10
in #h @ glass home → $0.00
in #h @ glass if → $0.00
in #h @ glass own → $0.00
in #h @ phone coin → 149.90 | 158.40 | 3,021.9 | 3,161.2
isolated @ phone trade → 1× | 2× | 3× | 5× | 10× | 20×
network fee → $1.00
no closed trades @ glass activity → 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 1
no closed trades @ glass home → 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 1
only you hold it → $0.00 | 0%
perpetual @ glass coin → 151.30 | −3.07% | 3,127.4 | +2.00%
perpetual @ glass done → 50,250 | +2.53%
perpetual @ glass home → 50,250 | +2.53%
perpetual @ glass order → 3,127.4 | +2.00% | 50,250 | +2.53%
perpetual @ phone coin → $151 | 30 | −3.07% | $3,127.4 | +2.00%
rose @ phone markets → 0
rose and @ glass markets → 1
~, ~ UTC → $0.00
· #d @ desk funding → $0.00
· #d @ desk history → $0.00
Trading account @ desk whole → $0.00
# at worst entry # @ desk whole → −$0.31 50,502
Loss at worst entry # → 3,143.1 | −$30.40
Closed before fees @ glass activity → $0.00
Closed before fees @ glass home → $0.00
Unrealized PnL before fees → $0.00
 @ glass trade → 148.27 | 154.33 | 2,135.58 | 8,542.33 | 1.2 | 3,189.9 | 3189.9
Stop loss #. It closes the trade by itself there. @ glass trade → 3,253.7 | 51,255 | 157.42
Stop loss price: # @ glass trade → 3,221.2 | 51,758 | 155.84 | 158.96 | 3,285.6 | 3,253.7 | 51,255 | 157.42
Limit price @ glass trade → $1235 | 10 | 20 | 7 | 1 | 25
Amount @ glass send → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass shift → 6,543.21 | 1.2
Amount @ glass shift → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass add → 6,543.21 | 1.2
Amount @ glass add → $100 | $500 | $1,000 | $5,000 | $20 | $200 | $50
 @ glass people → 6,543.21 | 1.2
`;
const TRUE_PART = `
 @ phone home → $13,793.91
 @ phone own → $13,793.91
 @ phone there → +3.5% | −6.7% | +5.8% | −7.3% | −14.1% | −$569.50 | −$7.30 | $13,599.23 | $14,161.43 | +$357.40 | $14,526.13 | −$200.10 | −$9.63 | +$489.90 | +$261.00 | −$432.06 | −$639.00 | −$462.84 | −$67.00
 · High @ desk ticket → 152.36 | 147.82 | 141.77 | 134.20 | 151.30
 · Low @ desk ticket → 147.67 | 145.10 | 143.58 | 140.56 | 132.99 | 125.43 | 136.02 | 128.45 | 120.89 | 151.30
# BTC @ glass deal → 0
# BTC at # @ phone activity → −$275.60 | −$63.93
# ETH at # @ phone activity → +$85.91 | −$52.10 | +$75.90 | +$33.40 | −$61.10 | +$86.40 | +$37.90 | −$70.10 | +$96.90 | +$42.40 | −$79.10 | +$107.40 | +$46.90 | −$88.10 | +$117.90 | +$51.40 | +$18.31
# SOL at # @ phone activity → −$49.87 | −$41.62
# above the mark price now → 10% | 15% | 25% | 50% | 1% | 2% | 3% | 5% | 8%
# away @ glass trade → 1.9% | 4.5%
# below now @ glass markets → 6.3%
# below the mark price now → 1% | 2% | 3% | 5% | 8%
# below the price now → 2% | 3% | 5% | 8% | 12%
# ended, # won @ glass coin → −$51.48 | +$471.04 | +$5.71 | +$17.62 | +$83.94
# ended, # won @ glass markets → −$51.48 | +$5.71
# ended, # won @ phone coin → −$51.48 | +$471.04 | −$42.42 | +$17.62
# of everything you have @ glass coin → 6.25 | 0.0321
# of everything you have @ glass markets → 6.25
#d @ desk history → $6.27
, # of equity from now if it fills at the stop loss. From its entry it → 4.4% $280.59
, or press on the chart → 40
, since you got in → −$306.00 | −$272.00 | −$762.85 | −$307.50 | −$58.00
A calm day: none of # moves twice as far as usual @ glass markets → 2
After reserve → $7,432.10
Alert → 8.7%
Bitcoin never rose # or more from the daily open in the last ~. @ phone trade → 1.9%
Equity @ glass sure → $11,801.00
All your places together → $13,793.91
At a price → 1 | 5
At stop loss from entry → −$293.58
At stop loss from now · est. after fees → −$539.91
Limit price @ glass trade → $11 | 1
At take profit, # → −4.5% | −6.4%
At worst @ asked what → −$11,533.23 | −$3,325.49
Stop loss @ phone trade → +1.9% | −0.1% | −2.0%
Stop loss price: # → 51,200 | 51,758
Stop loss @ desk whole → 49,245
Stop loss @ glass markets → 47,100 | −$539.91
Available @ desk a → $7,432.10
Available @ desk ticket → $7,432.10
BTC moved down at least # from the daily open on # of the last # compl @ desk whole → 2.00% 0 89 2.00% 0 89
Back to now → $13,557 | 93 | −$610.80
Best and worst @ phone coin → −$51.48 | +$137.80 | −$116 | −$42.42 | +$17.62
Can leave now @ glass place → $717
Can leave now @ phone place → $717.17
Change by trade → −$506.26
Change from now → −$854.25
Changed what you have by → +$85.91
Checking exits → −$590.75 | +$299.69 | +$263.50 | +15.9% | −$48.30 | −9.9% | −$330.79 | −42.2% | +$331.50 | +39.4% | +$9.00 | +0.9%
Close your ETH long at its entry and you’d still be down #. → $6.27
Cross · # @ desk whole → 1×
Day @ glass markets → +2.5%
Dec @ glass activity → 14 | 15 | 16 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 2 | 3 | 4 | 5 | 6
Dec @ glass home → 14 | 15 | 16
Dollars @ glass worth → $13,062.84
Dollars in trading @ glass if → $11,839.41
Dollars in trading @ glass own → $11,839.41
Dollars in trading @ phone own → $11,839.41
ETH sold @ column room → $62.51
ETH sold @ glass line → +$85.91
Equity # @ desk ticket → $12,345.32
Equity # @ desk whole → $12,345.39
Esc → −10% $13,558
Ethereum @ phone own → 3,127.4 | +2.00%
Everything you’d have → −$569.50 | −$7.30 | $13,599.23 | $14,161.43 | $14,526.13 | +$357.40 | −$200.10 | −$9.63 | +$489.90 | +$261.00 | −$432.06 | −$639.00 | −$462.84 | −$67.00
Everything, before fees → −$611 | +$770 | −$1,296 | +$1,113
Fees @ glass deal → $0.00
Available @ glass sure → $7,432.10
Free to use after → $7,011.11 | $7,432.10
Friday ~, #, checking… → $0.00
Highest ever @ glass markets → 70,350
If BTC falls #, your long costs about #. That the exchange closes a tr → 5% $427
If Bitcoin falls #, you lose # → 6.5% $552.50 | 60% $5,125.50
If Bitcoin falls #, you lose # on what could be read → 10% $854.25
If Ethereum goes to zero, you lose # on what could be read → $7,712.84 | $100.39
If SOL falls #, your SOL and your long cost about # together. → 10% $465
If Solana falls #, you make # → 14% $357.40 | 20% $506.98
If everything falls #, you lose # on what could be read → 25% $1,400.12 | 25% $3,272.21
If everything falls #, you’d lose about #. Of your trades, one would b → 10% $1,234
If everything falls #, you’d lose about #. That the exchange closes a  → 10% $611
If everything goes to zero, you lose # on what could be read → $1,983.84 | $11,479.95
If the stop loss fires, # → +1.9% | −0.1% | −2.0%
In a day @ glass trade → −$25.39 | +$31.00
In a week @ glass trade → −$58.68 | −$2.90
Entry price # @ glass markets → 48,700
Entry price @ glass markets → 48,700
In your wallet, coins and dollars @ column worth → $717.17
In your wallet, coins and dollars @ phone worth → $717.17
Isolated · # → 1×
It cost so far @ glass markets → −$4.18
It is → $14,108.23
It was @ column wide → $10,685.13
It was @ column worth → $10,685.13
Kept by: Only you → $717.17
Leverage → 1× | 2× | 3× | 5× | 10× | 20× | 40× | 7× | 8×
Liquidation @ glass markets → 19,344
Liquidation @ phone coin → 167.86 | 10.9% | 61.5% | 118.40 | 21.7% | 2,790.6 | 10.8%
Liquidation @ phone margin → 118.40
Liquidation, from entry @ phone coin → −$429.18
Long @ glass if → 5 | +$263.50 | +15.9% | 45,225 | 1
Long @ glass own → 45,225
Long @ phone coin → −$107.20 | +$137.80 | +$59.30
Long @ phone own → 45,225
Margin used @ desk account → $1,650.56
Monday ~, #, checking… → $0.00
Not known → $13,003.34 | $717.17
Nov @ glass activity → 1
Only you → 3 | $717.17
Only you have the key @ glass money → $1.20 | $717.17
Only you hold it → $717.17
Open → −$854.25
Stop loss, a price: # → 3064.9
Unrealized PnL @ desk ticket → +$331.50
Unrealized PnL @ desk whole → +$263.50
Open on the desk @ glass markets → 48,620 50,990
Open orders → 3
Open positions @ glass if → −$291.06
Open positions @ glass own → −$291.06
Open positions @ phone own → −$291.06
Price change · # at # estimated # → −5% 47,738, −$293.58
Projected account value → $13,557 | 93 | −$610.80
SOL @ glass home → 151.20 | −3.07%
SOL is nearest, # away → 21.7%
SOL you own, to its stop loss → −$109.38
Saturday ~, #, checking… → $0.00
Sell if the mark price falls to → 12%
Short @ glass home → −$48.30 | −9.9%
Short @ glass if → −$48.30 | −9.9%
Short @ glass own → −$48.30 | −9.9%
Short @ phone own → −$48.30 | −9.9%
Show → 2 | 5
Solana @ phone own → 151.30 | −3.07%
Solana never fell # or more from the daily open in the last ~. → 14.1%
Stop → −$269.96
Stop # not placed yet. Arrows move it, Enter reviews. → 49,245,
Sunday ~, #, checking… → $0.00 | −$2.29
Take profit @ phone trade → −4.5% | −6.4% | +1% | +2% | +3% | +5%
Take profit price: # → 48,000
That is # away. → 21.7%
The stop loss on SOL covers # of #. # lower · Liquidation: about −⁠# b → 12 30 21.7% $677.40 $828.78
Liquidation price → 118.40
The week → 30
Thursday ~, #, checking… → $0.00
To liquidation from there → 58.8%
Today @ glass activity → +$12.62
Total @ desk book → 151.29 | 40.00 | 151.28 | 80.00 | 151.27 | 240.00 | 151.26 | 160.00 | 400.00 | 3,127.3 | 40.0000 | 40.000 | 3,127.2 | 80.0000 | 120.000 | 3,127.1 | 240.000 | 3,127.0 | 160.0000 | 400.000
#h volume @ glass markets → $913M
Trades @ glass if → −$506.26
Trades @ glass own → −$506.26
Trades @ phone own → −$506.26
Trading @ glass money → $1.20
Tuesday ~, #, checking… → $0.00
Up to # @ phone pro → 40× | 50,250 | +2.53%
Valid for → 17 | 16 | 12
Loading chart → 50,250 | 3,127.4 | 151.30 | 81.40 | 2.115 | 21.35 | 14.62 | 148.70 | 6.125
Wednesday ~, #, checking… → $0.00
What # could do @ glass trade → $900
What could be read → $13,793.91 | $13,793 | $14,168.73 | $14,168 | 73 | $945.00 | 6.25 | $100.39 | 0.0321 | −$28.75 | −2.95% | +$1.97 | +2.00% | 91
What could be read: # → $13,793.91 | $14,168.73
What it changed in all you have → −$1.89 | −$49.87 | −$2.82 | −$0.22 | −$0.23
Spot PnL after fees → +$5.71
With this order @ desk whole → −$293.58
Year @ glass worth → $13,793.91
You earn when it falls → 50,250 | +2.53% | 151.30 | −3.07%
Your # SOL → −$132.50 | −$189.00
Your # SOL, from now → −$132.50
Your coins @ asked what → −$209.77 | −$699.71 | −$240.22
Your coins @ glass if → +$126 | −$134 | +$144
Your long # → −$854.25 | −$552.50 | −$5,125.50
Your long #, after your buy at # → −$7,712.84
Your other coins have no stop loss, worth → $257.34
Your trades @ asked what → −$1,774.07 | −$1,265.65 | −$10,780.24 | −$3,031.99
Your trades @ glass if → −$506 | +$644 | −$1,162
Your wallet @ asked how → $717.17
Your wallet @ glass add → $717.17
Your wallet @ glass home → $817.55
Your wallet @ glass money → $817.55 | $1.20 | $717.17
Your wallet @ glass people → $717.17
Your wallet @ glass send → $717.17
Your wallet @ glass shift → $717.17
Your wallet, can leave now → $717.17
a day @ glass markets → −$0.41
at least @ desk whole → 2.0%
best → +$138
checking… → $0.00 | 14 | −$64.53 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 1 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | −$2.29 | 15 | +$80.05 | 16 | −$334.08
fell in ~. Median move @ glass markets → +2.0%
in #h @ glass money → $1.20
of what you trade with → −$137.93
on the SOL you sold, fees inside → −$42.42
only you hold it → $717.17
perpetual @ glass markets → 50,250 | +2.53%
rose and @ glass markets → 1
worst → −$116
`;
const TWICE = `
column worth: at the end → $0.00
desk a ticket and its stops: You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
desk account: Trading → $0.00
desk book SOL-PERP: Spread # → 40.00 | 120.00
desk book SOL-PERP: Total → 30.00 | 90.00
desk history: ETH · Amount → −$1.10
desk market BTC-PERP: BTC-PERP → 5 | 0
desk sure cancel: Equity → $12,345.67
desk sure close at a price: Equity → $5,261.40
desk sure close, stop to entry: Review · Close # → 25%
desk sure ladder: Equity → $12,345.67 | $5,261.40
desk sure more margin: Equity → $12,345.67 | $11,801.00
desk sure no stop: Equity → $12,345.67
desk sure open without a stop: Equity → $12,345.67 | $5,261.40
desk sure protect: Equity → $12,345.67
desk whole: BTC-PERP → 5 | 0
desk whole: You lost # today. Your own limit is #. New trades open again tomorrow  → $544.67 $500
glass activity: # at # → 1.4 3,190.5 | 0.11 47,010
glass activity: Dec → −$2.29
glass activity: no closed trades → −$2.29
glass answer what did i make this month:  → 1 | 3 | 5 | 7 | 9 | 11
glass coin ETH: Long → 1.5 | 3.5
glass deal BTC-PERP : # BTC → 0.17 | 0.02
glass deal SOL-PERP : # SOL → 23 | 30
glass exit SOL SOL-PERP stop 158: # above the mark price now → 0.5%
glass home: # times as far → 1 | 3
glass home: Dec → −$2.29
glass home: Everything you have → $0.00
glass home: Entry price # → 48,700 | 140.25
glass home: no closed trades → −$2.29 | −$42.42
glass if close half: Everything you have → $0.00
glass if close half: Long → 47,100 | 55,500
glass margin SOL SOL-PERP add 50: Free to use → $7,011.11
glass margin SOL SOL-PERP add 50: In this trade → $513.72
glass margin SOL SOL-PERP take 10: Free to use → $7,011.11
glass margin SOL SOL-PERP take 10: In this trade → $513.72
glass markets: # times as far → 1 | 3
glass money: closed → $1.00
glass money: network fee → $1.00
glass own home: Everything you have → $0.00
glass own home: Long → 47,100 | 55,500
glass place trading: Year → $0.00
glass sure cancel: Equity → $12,345.67
glass sure ladder: Equity → $12,345.67
glass sure no stop: Equity → $12,345.67
glass sure no stop: Available → $7,011.11
glass sure open without a stop: Equity → $12,345.67
glass sure protect: Equity → $12,345.67
glass sure protect: Available → $7,011.11
glass trade BTC BTC-PERP short 900 5 51200 48000: , or press on the chart → 5
glass trade BTC BTC-PERP short 900 5 51200 48000: at → 3% | 5%
glass trade ETH ETH-PERP long 500: , or press on the chart → 1
glass trade ETH ETH-PERP long 500: at → 3% | 5%
glass trade SOL SOL-PERP short 40 153 157: , or press on the chart → 1
glass trade SOL SOL-PERP short 40 153 157: at → 3% | 5%
glass worth: Year → $0.00
phone add: Send USDC on Base Sepolia to → 1717
phone coin BTC: Best and worst → −$66.22
phone coin ETH: Best and worst → +$83.94 | +$17.62
phone coin ETH: Long → 1.5 | 3.5
phone coin SOL: Best and worst → −$51.48 | −$42.42
phone done buy a coin: Bought # SOL → 1.98
phone home: Best and worst → +$83.94 | −$66.22
phone home: Can leave now → $4,256.40
phone home: Entry price # → $151.30 | 149.20
phone home: Long → 1.5 | 3.5
phone margin SOL SOL-PERP add 50: Free to use → $7,011.11
phone margin SOL SOL-PERP take 10: Free to use → $7,011.11
phone money: Can leave now → $4,256.40
phone own home: Long → 47,100 | 55,500
phone place trading: In your account at Hyperliquid. Only you can take it out → $0.00
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo 100: # ETH → 0.0321
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo ETH 0.01: # ETH → 0.0321
phone sure ladder: Equity → $12,345.67
phone sure no stop: Available → $7,011.11
phone sure no stop: Equity → $12,345.67
phone sure open without a stop: Equity → $12,345.67
phone sure protect: Available → $7,011.11
phone sure protect: Equity → $12,345.67
phone worth: at the end → $0.00
`;
const UNREAD_SIGNS = `
glass stories of trades → 0 0 0 1 3 3 3 1 0 0 0 0 0 3 0 1 0 0 0
glass if close half → 15 15 6 4 2 4 6 1 6 4 5 7 6 9 9 5 7 5 7
glass if close, stop to entry → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if close at a price → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if protect → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if open → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if open without a stop → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if add → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if buy a coin → 1 1 1 1 0 0 1 0 1 1 1 1 1 0 1 0 1 0 0
glass if ladder → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 1 1 1
glass if -0.1 → 3 3 3 3 1 1 3 3 3 3 3 3 3 3 3 1 3 3 3
glass if 0.12 → 3 3 3 3 0 0 3 3 3 3 3 3 3 3 3 0 3 3 3
glass if sent → 1 1 1 0 2 0 0 2 1 1 1 1 2 2 1 2 1 2 2
glass if moved → 2 2 2 0 0 0 2 0 2 2 2 2 2 0 2 1 2 2 2
column room activity 0 → 1 1 1 0 0 0 0 0 1 1 1 1 1 0 1 0 1 1 1
glass sure close half → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure close half → 0 0 0 0 2 2 2 2 2 0 0 0 0 0 0 0 0 0 0
desk sure close, stop to entry → 0 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 0 0 0
desk sure close all → 0 0 0 0 2 2 2 2 2 0 0 0 0 2 0 0 0 0 0
glass sure flip → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure flip → 0 0 0 0 2 3 3 3 3 0 0 0 0 0 0 0 0 0 0
glass sure protect → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure protect → 0 0 0 0 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure no stop → 0 0 0 0 3 3 3 2 3 0 0 0 0 0 0 0 0 0 0
glass sure open → 1 1 0 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
phone pro BTC → 0 0 2 2 0 0 0 1 0 1 0 1 1 2 0 1 0 0 0
phone pro ETH → 0 0 2 2 1 0 0 1 0 1 0 1 1 2 0 1 0 0 0
phone sure open → 0 0 0 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
desk sure open → 0 0 0 0 3 4 4 3 3 0 0 0 0 0 0 0 0 0 0
desk sure open without a stop → 0 0 0 0 3 4 4 3 3 0 0 0 0 0 0 0 0 0 0
glass sure add → 1 1 0 0 1 1 1 0 0 0 0 1 1 0 0 0 0 0 0
phone sure add → 0 0 0 0 1 1 1 0 0 0 0 1 1 0 0 0 0 0 0
desk sure add → 0 0 0 0 3 4 4 3 3 0 0 0 0 0 0 0 0 0 0
desk sure buy a coin → 0 0 0 0 1 1 1 1 1 0 0 0 0 1 0 0 0 0 0
glass sure ladder → 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk sure ladder → 0 0 0 0 2 3 3 3 3 0 0 0 0 0 0 0 0 0 0
desk sure more margin → 0 0 0 0 2 2 2 2 2 0 0 0 0 2 0 0 0 0 0
desk sure cancel → 0 0 0 0 2 2 2 2 2 0 0 0 0 0 0 0 0 0 0
glass sure change → 0 0 0 0 0 0 0 0 0 0 1 1 1 1 1 0 1 0 1
glass done close half → 3 3 3 3 4 4 4 3 3 3 3 3 3 3 3 3 4 3 3
desk day left → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0
glass door → 1 1 1 0 0 0 0 0 1 0 1 1 1 0 0 0 0 1 1
glass read → 1 1 1 1 4 4 4 1 1 1 1 1 1 0 1 0 1 1 1
phone close BTC → 1 1 1 1 0 0 0 0 1 1 1 1 1 1 0 0 1 1 1
phone close SOL → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 0 1 1
desk last → 0 0 0 0 0 0 0 0 0 3 0 0 0 5 0 5 0 0 0
desk whole → 1 6 9 5 12 12 6 1 3 2 3 2 3 2 7 3 6 2 2
glass home → 25 25 17 17 20 17 19 15 5 4 5 6 5 60 9 4 7 4 6
phone home → 5 6 8 5 8 2 2 1 3 4 2 5 4 7 7 3 4 4 4
glass own home → 14 14 5 3 2 5 6 2 5 3 4 6 5 9 8 4 6 4 6
phone own home → 2 3 2 0 2 6 7 1 3 4 2 5 4 6 7 3 4 4 4
phone there BTC 52000 → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0
phone there BTC 46900 → 0 0 0 0 1 1 1 0 0 0 0 0 0 0 0 1 1 0 0
phone there SOL 160 → 0 0 0 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0
phone there ETH 2900 → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 1 0 0 0
phone there SOL 130 → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0
glass money → 7 7 6 3 5 3 6 8 7 6 4 7 15 3 3 9 3 12 12
glass activity → 2 2 2 4 7 8 8 5 2 2 2 9 9 41 2 9 2 2 2
glass markets → 3 3 1 0 5 5 7 4 1 0 3 1 1 5 3 0 1 1 1
phone money → 2 2 2 1 2 1 1 2 2 1 1 2 8 2 1 4 0 6 6
phone activity → 2 2 2 0 0 0 0 0 1 1 1 1 1 0 1 0 1 1 1
phone markets → 2 2 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0
glass worth → 1 1 1 1 1 0 3 3 1 1 1 1 9 1 1 4 1 7 7
phone worth → 1 1 1 0 2 1 5 3 1 1 1 1 8 1 1 2 1 6 6
glass taken → 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
phone taken → 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass trades → 1 1 1 0 4 4 4 0 1 0 1 1 1 4 4 1 3 1 1
glass place trading → 1 1 1 1 0 0 0 0 1 1 1 1 3 1 1 3 1 3 3
phone place trading → 1 1 1 0 0 0 0 0 1 1 1 1 4 0 1 2 1 3 4
glass place wallet → 1 1 1 0 0 0 0 0 1 1 1 1 2 0 1 0 1 2 2
phone place wallet → 1 1 1 0 0 0 1 0 1 1 1 1 4 0 1 0 1 4 4
glass next → 1 1 1 0 0 0 0 0 1 0 0 1 1 0 1 0 1 0 1
phone next → 1 1 1 0 0 0 0 0 1 0 0 1 1 0 1 0 1 0 1
glass away → 1 1 1 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1
glass coin SOL → 1 1 1 2 5 5 7 4 1 0 1 1 1 5 3 0 1 1 1
phone coin SOL → 1 1 1 1 6 6 7 2 1 0 1 1 2 6 5 0 1 2 2
glass coin ETH → 1 1 1 0 2 0 2 2 1 1 1 1 1 3 3 1 1 1 1
phone coin ETH → 1 1 1 0 1 0 1 1 1 0 1 1 2 5 5 1 1 2 2
glass order o-lim → 1 1 1 0 0 0 0 0 1 1 1 1 1 1 1 0 1 0 1
phone order o-lim → 1 1 1 0 0 0 0 0 1 1 1 1 1 1 1 0 1 0 1
glass order c-part → 1 1 1 0 1 1 0 0 1 0 1 1 1 1 1 0 1 0 1
glass line f3 → 1 1 1 0 0 0 0 0 1 1 1 1 1 0 0 0 1 1 1
phone line f3 → 1 1 1 0 0 0 0 0 1 1 1 1 1 0 0 0 1 1 1
glass swap SOL sell 2 → 2 2 2 2 0 0 2 1 1 2 2 2 1 2 2 0 2 0 0
phone swap SOL sell 2 → 1 1 2 2 0 1 2 1 1 2 2 2 1 3 2 1 2 1 1
glass swap SOL buy 100 → 1 1 1 1 1 0 2 1 1 2 2 2 1 2 2 0 2 0 0
phone swap SOL buy 100 → 0 0 1 1 1 0 1 0 1 1 1 1 1 1 1 1 1 1 1
glass trade ETH ETH-PERP long 500 → 1 1 1 2 1 1 1 0 1 1 1 1 1 0 0 1 0 0 0
phone trade ETH ETH-PERP long 500 → 0 0 1 1 1 1 1 0 1 1 1 1 1 1 1 1 1 1 1
glass exit SOL SOL-PERP stop 158 → 2 2 1 1 1 1 1 0 1 1 1 1 1 1 2 1 0 1 1
phone exit SOL SOL-PERP stop 158 → 1 1 1 1 1 1 1 0 1 1 1 1 1 1 2 1 0 1 1
glass exit BTC BTC-PERP target 56000 → 2 2 1 1 0 1 1 0 1 1 1 1 1 1 0 0 3 1 1
phone exit BTC BTC-PERP target 56000 → 1 1 1 1 0 0 0 0 1 1 1 1 1 1 0 0 1 1 1
glass margin SOL SOL-PERP add 50 → 2 2 1 1 0 0 0 0 1 1 1 1 1 1 1 1 0 1 1
phone margin SOL SOL-PERP add 50 → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 0 1 1
glass alert BTC BTC-PERP 52000 → 2 2 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
phone alert BTC BTC-PERP 52000 → 1 1 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
glass share BTC-PERP → 2 2 1 0 3 3 3 0 1 0 1 1 1 0 0 0 3 1 1
phone share BTC-PERP → 1 1 1 0 3 3 3 0 1 0 1 1 1 0 0 0 3 1 1
glass deal BTC-PERP  → 2 2 2 0 1 1 1 0 2 2 2 2 2 0 2 4 2 0 2
phone deal BTC-PERP  → 1 1 1 0 1 1 1 0 1 1 1 1 1 0 1 4 1 0 1
glass deal ETH-PERP ETH-PERP:f4 → 2 2 2 0 0 0 0 0 2 2 2 2 2 0 2 0 2 2 2
glass trade BTC BTC-PERP short 900 5 51200 48000 → 2 2 1 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0
phone trade BTC BTC-PERP short 900 5 51200 48000 → 1 1 1 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0
glass trade SOL SOL-PERP short 40 153 157 → 1 1 0 0 0 0 0 0 1 1 1 0 0 0 0 0 0 0 0
phone trade SOL SOL-PERP short 40 153 157 → 1 1 1 1 1 1 1 0 1 1 1 1 1 1 0 0 0 0 0
glass swap ETH sell 0.01 → 2 2 2 1 0 0 1 1 0 1 1 1 0 1 1 0 1 0 0
phone swap ETH sell 0.01 → 1 1 2 1 0 0 1 1 0 1 1 1 0 1 1 0 1 0 0
glass swap SOL sell 3 160 → 2 2 2 2 1 1 2 1 1 2 2 2 1 3 2 1 2 1 1
phone swap SOL sell 3 160 → 1 1 2 2 1 1 2 1 1 2 2 2 1 3 2 1 2 1 1
glass exit BTC BTC-PERP stop 49500 → 2 2 1 1 1 1 1 0 1 1 1 1 1 1 0 0 3 1 1
phone exit BTC BTC-PERP stop 49500 → 1 1 1 1 1 1 1 0 1 1 1 1 1 1 0 0 2 1 1
glass exit SOL SOL-USDC stop 140 → 2 2 1 1 0 2 1 0 1 1 1 1 1 1 1 0 1 1 1
phone exit SOL SOL-USDC stop 140 → 1 1 1 1 0 2 1 0 1 1 1 1 1 1 1 0 1 1 1
glass exit SOL SOL-USDC target 170 → 2 2 1 1 0 2 1 0 1 1 1 1 1 1 1 0 1 1 1
phone exit SOL SOL-USDC target 170 → 1 1 1 1 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1
glass margin SOL SOL-PERP take 10 → 2 2 1 1 0 0 0 0 1 1 1 1 1 1 1 1 0 1 1
phone margin SOL SOL-PERP take 10 → 1 1 1 1 0 0 0 0 1 1 1 1 1 0 1 1 0 1 1
glass line f1 → 1 1 1 0 1 1 1 0 1 1 1 1 1 0 0 0 1 1 1
glass line f7 → 1 1 1 0 0 0 0 0 1 1 1 1 1 0 0 0 1 1 1
glass send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo ETH 0.01 → 1 1 2 1 1 0 2 1 1 1 1 1 1 0 1 1 1 0 1
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo ETH 0.01 → 1 1 2 0 2 0 0 2 1 2 0 2 2 2 0 2 1 2 2
glass shift wallet trading 100 → 1 1 1 1 2 0 2 1 1 1 1 1 1 0 1 1 1 0 1
phone shift wallet trading 100 → 2 2 2 0 2 0 0 2 2 2 0 2 2 0 0 2 1 2 2
glass deal SOL-PERP  → 2 2 2 0 1 1 1 0 2 2 2 2 2 1 2 0 2 0 2
phone deal SOL-PERP  → 1 1 1 0 1 1 1 0 1 1 1 1 1 1 1 0 1 0 1
glass deal BTC-PERP BTC-PERP:f6 → 2 2 2 0 0 0 0 0 2 2 2 2 2 0 2 0 2 2 2
glass deal ETH-PERP c-cut → 2 2 2 0 2 2 2 0 2 2 2 2 2 0 2 0 2 0 2
phone account → 1 6 6 5 5 5 5 5 6 6 5 6 6 5 6 5 5 5 5
glass add → 1 1 1 0 0 0 2 1 1 1 1 1 1 0 1 1 1 0 1
phone add → 2 2 2 0 0 0 0 0 2 2 2 2 2 0 1 0 1 1 1
glass people → 0 0 0 1 0 0 2 1 1 1 1 1 1 0 1 1 1 0 1
phone people → 1 1 1 0 0 0 0 0 1 1 1 1 1 0 1 0 1 0 0
column worth → 1 1 1 0 2 0 4 3 1 1 1 1 8 1 1 2 1 6 6
desk book SOL-PERP → 1 1 2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk book ETH-PERP → 1 1 2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
desk ticket SOL-PERP → 1 1 2 2 6 6 0 1 0 1 0 1 1 1 0 1 0 0 0
desk holding BTC-PERP → 0 0 0 0 1 1 1 0 0 1 0 0 0 0 0 0 1 0 0
desk holding SOL-PERP → 0 0 0 4 1 1 1 0 0 5 0 0 0 0 6 4 0 0 0
desk market BTC-PERP → 0 0 2 2 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
desk market ETH-PERP → 0 0 2 2 1 1 1 1 1 1 1 1 1 1 1 3 1 1 1
desk risks → 2 2 2 1 2 2 1 1 2 1 2 2 2 1 2 3 2 2 2
desk a ticket and its stops → 1 1 2 3 4 3 3 1 0 1 1 1 1 2 0 1 0 0 0
desk shared ETH-PERP → 1 1 1 1 0 0 1 0 1 0 1 1 1 1 0 0 0 1 1
desk shared BTC-PERP → 1 1 1 0 0 0 1 0 1 0 1 1 1 1 0 0 0 1 1
desk answer what did i pay in fees → 1 1 1 0 0 0 0 0 1 1 2 1 2 0 2 0 2 2 2
desk answer am i safe → 2 2 2 0 0 0 0 0 2 0 2 2 2 0 2 1 2 2 2
desk answer what happened while i was away → 1 1 1 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1
desk answer how much funding did i pay this week → 1 1 1 0 0 0 0 0 1 1 2 1 2 0 2 0 2 2 2
desk account → 1 1 1 0 0 0 0 0 1 1 1 1 1 1 1 1 1 1 1
desk orders → 1 1 1 0 0 0 0 0 1 3 1 0 1 5 1 5 1 0 1
desk history → 1 1 1 2 0 1 1 1 1 1 1 1 3 3 3 2 3 3 3
desk funding → 1 1 1 2 0 0 0 0 1 1 1 1 3 2 3 2 3 3 3
glass answer what is sol → 0 0 0 0 0 0 1 1 0 0 0 0 0 0 0 0 0 0 0
glass answer what is eth → 0 0 0 0 0 0 1 1 0 0 0 0 0 0 0 0 0 0 0
column wide worth → 0 0 0 0 0 1 5 4 0 0 0 0 0 0 0 0 0 0 0
column wide trades → 0 0 0 0 0 4 4 0 0 0 0 0 0 0 0 0 0 0 0
glass sure open without a stop → 0 0 0 0 0 1 1 0 0 0 0 0 0 0 0 0 0 0 0
phone sure open without a stop → 0 0 0 0 0 1 1 0 0 0 0 0 0 0 0 0 0 0 0
glass sure buy a coin → 0 0 0 0 0 2 1 1 0 0 0 0 0 0 0 0 0 0 0
glass done open → 0 0 0 0 0 2 2 2 0 0 0 0 0 0 0 0 0 0 0
phone done open → 0 0 0 0 0 2 2 2 0 0 0 0 0 0 0 0 0 0 0
glass done buy a coin → 0 0 0 0 0 2 2 2 0 0 0 0 0 0 0 0 0 0 0
phone done buy a coin → 0 0 0 0 0 2 2 2 0 0 0 0 0 0 0 0 0 0 0
glass done margin → 0 0 0 0 0 1 1 0 0 0 0 0 0 0 0 0 0 0 0
glass coin BTC → 0 0 0 0 0 3 3 0 0 0 0 0 0 0 0 0 0 0 0
phone coin BTC → 0 0 0 0 0 5 5 0 0 0 0 0 0 0 0 0 0 0 0
glass send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo 100 → 0 0 0 0 0 0 2 1 0 0 0 0 0 0 0 0 0 0 0
phone send 0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 TEST Bo 100 → 0 0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 0 0
glass deal SOL-PERP c-stop → 0 0 0 0 0 2 2 0 0 0 0 0 0 0 0 0 0 0 0
glass shift trading wallet 100 → 0 0 0 0 0 0 2 1 0 0 0 0 0 0 0 0 0 0 0
phone shift trading wallet 100 → 0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 0 0 0
asked how much do i have → 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0 0 0 0 0
asked how much sol do i have → 0 0 2 2 2 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked how much eth do i own → 0 0 2 2 0 0 0 0 2 0 0 2 0 2 0 0 2 0 2
asked how much money is in trading → 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0 0 0 0 0
asked what is in my wallet → 0 0 0 2 1 0 0 2 0 0 0 0 0 0 0 2 0 0 0
asked how much can i spend → 1 1 1 0 0 0 0 0 0 1 0 0 2 0 1 0 0 2 0
asked what did i make today → 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0
asked what did i pay in fees this month → 1 1 1 0 0 0 0 0 0 1 0 0 1 0 1 0 0 2 0
asked what did i pay in fees → 1 1 1 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0
asked why am i down → 1 1 1 0 0 0 0 0 0 1 0 0 1 0 1 0 0 2 0
asked why am i up today → 1 1 1 0 0 0 0 0 0 0 1 0 0 0 0 2 0 0 0
asked my last trade → 2 2 2 0 0 0 0 0 2 0 0 2 0 0 0 0 2 0 2
asked my best trade → 2 2 2 0 0 0 0 0 0 2 0 0 2 0 2 0 0 2 0
asked my worst trade → 2 2 2 0 0 0 0 0 0 0 2 0 0 0 0 0 0 0 0
asked my win rate → 2 2 2 0 0 0 0 0 2 0 0 2 0 0 0 0 2 0 2
asked which coin cost me most → 2 2 2 0 0 0 0 0 0 0 2 0 0 0 0 0 0 0 0
asked my leverage → 2 2 2 0 0 0 0 0 2 0 0 2 0 0 0 0 1 0 2
asked open trades → 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 2 0
asked open orders → 2 2 2 0 2 0 0 0 0 0 2 0 0 0 0 0 0 0 0
asked my alerts → 2 2 2 0 0 0 0 0 2 0 0 2 0 2 0 0 0 0 2
asked my pnl → 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 2 0
asked which trade is losing → 2 2 2 0 0 0 0 0 0 0 2 0 0 0 0 0 0 0 0
asked when is the next funding → 2 2 2 1 0 1 0 0 2 0 0 2 0 2 0 0 1 0 2
asked am i safe → 2 2 2 0 0 0 0 0 0 0 2 0 0 0 0 1 0 0 0
asked can i walk away → 2 2 2 1 0 1 0 0 2 0 0 2 0 1 0 0 2 0 2
asked what can i lose → 2 2 2 2 0 0 5 0 0 2 0 0 2 0 5 0 0 2 0
asked how much is at risk → 2 2 2 2 4 0 0 2 0 0 2 0 0 0 0 1 0 0 0
asked when do i get liquidated → 2 2 2 0 0 0 0 0 2 0 0 2 0 0 0 0 1 0 2
asked where is my btc liquidated → 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 2 0
asked my entry in sol → 0 0 2 2 0 1 0 0 2 0 0 2 0 2 0 0 2 0 2
asked who did i send money to → 2 2 2 0 0 0 0 0 2 0 0 2 0 2 0 0 0 0 0
asked what if btc falls 10% → 0 0 2 2 3 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked what if sol rises 20% → 0 0 2 2 0 1 0 0 2 0 0 2 0 2 0 0 2 0 2
asked what if everything falls 10% → 2 2 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked what if everything goes to zero → 2 2 2 2 3 0 0 2 0 0 2 0 0 0 0 3 0 0 0
asked what if btc hits 47000 → 0 0 2 2 0 1 0 0 2 0 0 2 0 2 0 0 2 0 2
asked what if eth doubles → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked why is sol down → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked what are the fees → 1 0 1 1 0 0 1 0 0 1 0 0 0 0 1 0 0 1 0
asked how far to liquidation → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0
asked are my positions protected → 0 0 0 0 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0
asked what happened while i was away → 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
asked which trades have no stop → 0 0 0 0 0 0 1 0 0 0 0 0 0 0 2 0 0 0 0
asked how is my btc doing → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked how much btc do i own → 0 0 2 2 2 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked how much doge do i have → 0 0 0 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 0
asked where is my eth liquidated → 2 2 2 0 0 0 0 0 0 0 2 0 0 0 0 1 0 0 0
asked how much funding does my btc cost a day → 2 2 2 1 0 0 2 0 0 1 0 0 2 0 1 0 0 2 0
asked fees on btc → 1 0 1 1 0 0 0 0 0 0 1 0 0 0 0 1 0 0 0
asked what did i make on eth this week → 0 0 2 2 0 0 0 0 2 0 0 2 0 2 0 0 2 0 2
asked what did i make on sol → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked what did i make on btc this month → 0 0 2 2 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked my best trade this month → 2 2 2 0 0 0 0 0 2 0 0 2 0 0 0 0 2 0 2
asked my worst trade last month → 2 2 2 0 0 0 0 0 0 2 0 0 2 0 2 0 0 2 0
asked what did my btc cost me so far → 0 0 2 2 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked how much can my btc lose → 0 0 2 2 0 0 0 0 2 0 0 2 0 2 0 0 2 0 2
asked how much can my sol lose → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked how much can my eth lose → 0 0 2 2 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked which trades lose money → 2 2 2 0 0 0 0 0 2 0 0 2 0 0 0 0 0 0 2
asked which trades win → 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 2 0
asked when did i buy sol → 0 0 2 0 1 0 0 0 0 0 2 0 0 0 0 0 0 0 0
asked what if btc rises 5% → 0 0 2 2 2 0 0 2 0 0 2 0 0 0 0 0 0 0 0
asked what if sol hits 130 → 0 0 2 2 0 1 0 0 2 0 0 2 0 2 0 0 2 0 2
asked what if eth hits 2900 → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked what if eth goes to zero → 0 0 2 2 3 0 0 2 0 0 2 0 0 0 0 3 0 0 0
asked what if sol falls 20% → 0 0 2 2 0 1 0 0 2 0 0 2 0 2 0 0 2 0 2
asked my biggest trade → 2 2 2 0 0 0 0 0 0 2 0 0 2 0 2 0 0 2 0
asked how many trades did i win → 2 2 2 0 0 0 0 0 0 2 0 0 2 0 2 0 0 2 0
asked how much is in my wallet → 0 0 0 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 0
asked how much margin do i use → 0 0 0 2 0 0 0 2 0 0 0 0 0 0 0 1 0 0 0
asked my total → 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0 0 0 0 0
asked how much did i have a week ago → 0 0 0 2 1 0 0 2 0 0 0 0 0 0 0 2 0 0 0
asked how much did i have yesterday → 0 0 0 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 0
asked how much usdc do i have → 0 0 0 2 0 0 2 0 0 0 0 0 0 0 0 0 0 0 0
asked how much usdc is in my wallet → 0 0 0 2 1 0 0 2 0 0 0 0 0 0 0 2 0 0 0
asked how much funding do i pay a day → 2 2 2 1 0 1 0 0 2 0 0 2 0 2 0 0 1 0 2
asked what did i make on eth → 0 0 2 2 0 0 0 0 2 0 0 2 0 2 0 0 2 0 2
asked how much eth did i buy → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked what if everything falls 25% → 2 2 2 2 3 0 0 2 0 0 2 0 0 0 0 3 0 0 0
asked what if btc falls 60% → 0 0 2 2 0 1 0 0 2 0 0 2 0 2 0 0 2 0 2
asked my trades → 2 2 2 0 0 0 0 0 0 0 0 0 2 0 0 0 0 2 0
asked why is btc up → 0 0 2 2 0 0 2 0 0 2 0 0 2 0 2 0 0 2 0
asked how much cash do i have → 0 0 0 2 2 0 0 2 0 0 0 0 0 0 0 0 0 0 0
asked how much money is in spending → 0 0 0 2 0 1 0 0 0 0 0 0 0 2 0 0 0 0 0
asked how much does funding cost me a day → 2 2 2 1 0 0 2 0 0 1 0 0 2 0 1 0 0 2 0
asked how much risk do i have → 2 2 2 2 4 0 0 2 0 0 2 0 0 0 0 1 0 0 0
`;
/**
 * Where a page has a dash beside words that tell a figure elsewhere, and rightly so once all is read. Any other dash there is a figure left out.
 * Whoever adds one says why.
 */
const MAY_DASH: readonly (readonly [page: RegExp, words: RegExp])[] = [
  // A form before an amount is typed, or with one that buys nothing.
  [/^phone swap\b/, /^(All it costs, fees included|You get( about| at least)?|You pay at most|Price of one(, on average)?)$/],
  [/^phone (shift|close)\b/, /^(Arrives|Fee|Free to use after)$/],
  [/^phone trade\b/, /^It brings, fees included$/],
  [/^glass if\b/, /^(Leaves|Arrives)$/],
  // A trade that no price closes by force, and one that is still open.
  [/^phone trade\b/, /^Liquidation( of all of it)?$/],
  [/^phone pro\b/, /^Liq\. price$/],
  [/^glass deal\b/, /^Exit price$/],
  // Somebody who has nothing yet.
  [/^glass (money|home)$/, /^(Your trades|Your coins|Funding|Fees|Came in)$/],
];
const listed = (text: string): Map<string, Set<string>> =>
  new Map(
    text
      .split('\n')
      .filter(Boolean)
      .map((it) => [it.slice(0, it.lastIndexOf(' → ')), new Set(it.slice(it.lastIndexOf(' → ') + 3).split(' | '))]),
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
/** How many lines of a screen, or of an answer, say that something isn't read, in each state of `partly`, in its order. */
const signsIn = ({ lines }: { readonly lines: readonly string[] }): number => lines.filter((it) => UNREAD.test(it)).length;
const SIGNS = listed(UNREAD_SIGNS);
/** Nothing, told as an amount. It may be true, but never of just anything. */
const ZERO = /^[+−-]?\$0(\.00)?$/;
/** Every figure on these screens that the account doesn't explain. Beside words nobody knows, any figure of the account will do, and no zero. */
function untrue(seen: Seen, truth: ReadonlyMap<string, ReadonlySet<string>>, part?: typeof PART): string[] {
  const loose = new Set([...truth.values(), ...(part?.values() ?? [])].flatMap((all) => [...all].flatMap((it) => it.split(' '))));
  const wrong = new Set<string>();
  for (const [view, { said }] of seen) {
    let beside = '',
      before = new Set<string>();
    for (const { words, figures } of said) {
      if (words !== beside) before = new Set();
      beside = words;
      const kind = `${words} @ ${view.split(' › ')[0]!.split(' ', 2).join(' ')}`,
        here = truth.get(kind) ?? truth.get(words),
        partly = part?.get(kind) ?? part?.get(words);
      const twice = before.has(figures) && !SAME.get(`${view.split(' › ')[0]}: ${words}`)?.has(figures);
      before.add(figures);
      const fine =
        here || partly
          ? here?.has(figures) || partly?.has(figures)
          : figures.split(' ').every((it) => !MONEY.test(it) || (loose.has(it) && !ZERO.test(it)));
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
  /\b(no|none|nothing|never|nobody|without|safe|empty|clear|can leave|every|all of|haven’t|hasn’t|don’t|didn’t|isn’t|aren’t|not|yet|set (one|an?)|add (one|an?)|first|zero|only|covered|protected|done|gone)\b|^[+−]?\$?0(\.0+)?%?( (an?|in|per|this|so) .*)?$/i;
/** Words that say it isn't read. */
const UNREAD =
  /\b(un)?read(ing)?\b|unknown|(not|isn’t|aren’t) known|couldn|loading|check(ing|ed)|unconfirmed|a moment|can’t be (ruled|read|shown)|fresh|not counted|still looking for/i;
/** True whether or not anything was read. */
const ANYWAY =
  /^Not (moved|sent|credited): |\?$|^Stop # not placed yet\. |^The time, or a move of every price|^Only dollars can be sent from here\. |^(I can’t answer that yet|Nothing is sent yet\.|Only your own money|Open your wallet first to sign\..*|The account changed\. Nothing was sent\.|Nobody can tell you that|We give no advice .*|(Bitcoin|Ethereum|Solana) never (rose|fell) # or more from the daily open in the last ~\.|It waits until the price is there\. Nothing is traded before that\.|We watch until .* Then we ask you: nothing is sent without your yes\.|(If the stop loss only fills at|.*# if it only fills at) #|The exchange isn’t reporting how much you can withdraw, .*|Waiting for the day’s price range\. You can set a stop yourself\.|Digital money that no company .*|There will never be more than # million of them\.|If everything goes to zero, you lose #|SOL has no stop loss at the exchange\. .*)$/;
/** A heading beside its figure, or the choice of a form. */
const HEADING = /^(Can leave now|Spending, can leave now|# can leave your trading account|Post only)$/;
/** Real faults of the app that these laws found, and lines that are true, each only in the states where it stands. Whoever repairs a fault takes its line out. */
const KNOWN: readonly (readonly [view: RegExp, line: RegExp, only: RegExp])[] = [
  // True: a day on which no trade ended.
  [/^glass activity$/, /^\$0\.00$/, /\{\}/],
  // The costs of a trade of which only some fills are there.
  [/^glass deal /, /^\$0\.00$/, /\{\}/],
  // True: it has none.
  [/^glass sure close at a price$/, /^(Close all of your BTC long, .*|None|all of it can go)$/, /calm .*account/],
  // True of the bookings, which are read.
  [/^asked /, /^(Nothing was booked|No trade of yours closed) /, /"(account|days)|positions/],
  [/^desk (first|positions|whole|a ticket and its stops)$/, /^No open positions$/, /empty .*account/],
  // The review of an order whose side isn’t read yet names no side.
  [/ sure protect$/, /^(Stop, not set yet|(\. )?If the stop loss only fills at #:?)$/, /coin stops/],
  // The heading over what they have.
  [/^glass sure /, /^All of it$/, /^(new|back|later)|"old"/],
  // True, and the same page says so with an amount once all is read.
  [/ answer am i safe$/, /^ETH has no stop loss\.$/, /\{\}/],
  // A review opens from what is read, so nobody meets it before their account is.
  [/ sure /, /^((BTC|SOL): )?Connect your trading wallet first\.( SOL: Connect your trading wallet first\.)?$/, /"\*"|"days|"fees/],
  // True of the trade it opens, whose side isn’t read yet.
  [/^desk sure flip$/, /^No stop loss$/, /coin stops|positions|"old"/],
  // True: ETH has none.
  [/^glass read$/, /^Your (ETH|BTC) long has no stop loss\.$/, /"account|\{\}/],
  // What was read last, under "Last stop loss, not checked"; what is said of a coin in general; and a part that is covered, beside one that isn't known.
  [/^phone home$/, /^(Set one|Every use of the network is paid in it\.)$/, /"old"/],
  [/^asked which trades have no stop$/, /^Not fully protected: SOL$/, /"old"/],
  // How a whole trade is counted, said under a day whose trades began before it. That is true whatever is read.
  [/^phone activity$/, /^What a trade made counts everything it paid since its first day, also before this one\.$/, /\{\}/],
  // The answer in the column that says whether an order can only close.
  [/^desk orders$/, /^No$/, /\{\}/],
  // The form of a trade that turns into one that makes theirs smaller, once theirs is read.
  [/ trade BTC .* short /, /^None$/, /"\*"|coin stops|positions/],
  // The name of a place, over the words that it couldn't be read.
  [/^(glass|phone|column) (money|worth)$/, /^Protected money$/, /^back now \{"\*":"failed",/],
];
/** What a screen says of nothing, or of all being well, only while something isn't read. */
function early({ seen, whole, missing }: (typeof partly)[number]): string[] {
  const wrong = new Set<string>();
  const count = (lines: readonly string[]) => {
    const all = new Map<string, number>();
    for (const line of lines.map((it) => (/^[+−]?\$?0(\.0+)?%?$/.test(it) ? it : masked(it)))) all.set(line, (all.get(line) ?? 0) + 1);
    return all;
  };
  for (const [view, { lines }] of seen) {
    const usual = whole().flatMap((it) => (it.has(view) ? [count(it.get(view)!.lines)] : []));
    for (const [line, often] of count(lines))
      if (
        usual.every((it) => often > (it.get(line) ?? 0)) &&
        TELLS.test(line) &&
        ![UNREAD, ANYWAY, HEADING].some((it) => it.test(line)) &&
        !KNOWN.some(([where, what, only]) => where.test(view) && what.test(line) && only.test(missing))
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
type Missing = Readonly<Record<string, 'read' | 'loading' | 'failed' | 'old'>>;
const FILLS: readonly Missing[] = [
  { '*': 'loading' },
  { '*': 'failed' },
  { '*': 'loading', ...FIRST, book: 'loading' },
  // All of the account, and nothing of how the prices moved: that is read for everybody at once.
  { days: 'failed', past: 'failed', prices: 'failed', book: 'failed' },
];
const LOSES: readonly Missing[] = [
  { orders: 'failed', 'coin stops': 'failed', trades: 'failed', funding: 'failed', wallet: 'failed', past: 'loading' },
  { account: 'failed', moves: 'failed', rules: 'failed', worth: 'failed', positions: 'loading', alerts: 'failed' },
  { prices: 'loading', coins: 'loading', vaults: 'loading', days: 'loading' },
];
const SILENT: Missing = { '*': 'old', me: 'read' };
/** What isn't there the first time that somebody opens the page: what was read once stays, with its time, so only a new person sees this. */
const NEW: readonly Missing[] = [
  {
    wallet: 'failed',
    alerts: 'failed',
    rang: 'loading',
    'coin stops': 'failed',
    funding: 'failed',
    months: 'loading',
    fees: 'loading',
    bills: 'failed',
    orders: 'failed',
    moves: 'failed',
  },
  {
    account: 'failed',
    coins: 'loading',
    vaults: 'failed',
    months: 'failed',
    moves: 'loading',
    trades: 'loading',
    alerts: 'loading',
    rang: 'failed',
    rules: 'loading',
    fees: 'failed',
    worth: 'failed',
  },
  {
    positions: 'loading',
    orders: 'loading',
    'coin stops': 'loading',
    funding: 'loading',
    trades: 'failed',
    vaults: 'loading',
    spending: 'loading',
    rules: 'failed',
    worth: 'loading',
    lists: 'failed',
  },
];
/** Somebody comes back, and the newest isn't there yet. */
const BACK: readonly Missing[] = [
  { '*': 'loading', ...FIRST },
  { '*': 'failed', ...FIRST },
];
/** The same while the page shows a price 10% lower. */
const MOMENTS: readonly Missing[] = [{ coins: 'failed', orders: 'failed', trades: 'failed' }];
const LATER: readonly Missing[] = [{ orders: 'failed', account: 'loading', worth: 'loading', funding: 'failed', rang: 'loading' }];
/** The same of somebody with one trade and dollars, and of somebody who has nothing yet: there every early "none" would be believed. */
const CALM_NEW: readonly Missing[] = [
  { account: 'loading', orders: 'failed', trades: 'failed' },
  { positions: 'failed', coins: 'failed', moves: 'failed' },
];
const EMPTY_NEW: readonly Missing[] = [
  {
    positions: 'failed',
    orders: 'failed',
    trades: 'failed',
    alerts: 'failed',
    coins: 'failed',
    moves: 'failed',
    funding: 'failed',
    vaults: 'failed',
  },
];
type When = 'now' | 'if' | 'past' | 'later' | 'calm' | 'empty';
/** Each of those states: what the screens told in it, and what the same screens tell once all is read. */
const partly: { readonly missing: string; readonly seen: Seen; readonly whole: () => readonly Seen[]; readonly when: When }[] = [];
let now: Seen, fallen: Seen, risen: Seen, before: Seen, opened: Seen, later: Seen, calmly: Seen, empty: Seen;
const behind: Map<string, ReturnType<typeof readFrom>> = new Map(),
  laterBehind: typeof behind = new Map();
/**
 * What sends, signs, copies or leaves, and the "?" beside a word: it opens the manual, which tells no figure of the account. The switch "Pro" is remembered,
 * so it would turn every order page after it; Pro has pages of its own above.
 */
const NEVER =
  /^ *(What is .*\?$|Pro: |TEST|Review|Set it|Add bill|\+ Add|Save|Trade picture|Hide my|Send\b|Sign\b|Copy|Confirm|Delete|Remove|Close(?!d)|Half|Cancel|Withdraw|Try again|Back\b|Take the line away)/i;
const SPAN = /^ *(~|\d+ min|# ?[dhmw]|(Day|Week|Month|Year)( ?#[A-Z])?|# months?)$/i;
/** One of the days of a calendar. */
const DAYS = /^ *(\w+day|Yesterday|Today)\b.*(,|\d|#)/;
/** What the walk presses on Home after its rounds, in this order. */
const HOME_STOPS: readonly (readonly [view: string, stops: readonly RegExp[]])[] = [
  ['glass home', [/^Alert · ETH/, /^A?Aave\b/, /^Moving most$/, /^L?Chainlink\b/]],
];
/** What such a page can be sorted or cut by is its own. */
const LISTS = / (markets|activity|trades|history|best|month|year|lately)\b/;
const broken = new Map<string, string>();

const HOW =
  'Is the page right and this list old? Then write the lists again, as the comment above TRUE_NOW says, and read each line that changed';
/** Puts what stands on the pages now into the lists above. */
async function writeAgain(): Promise<void> {
  type Told = Map<string, Set<string>>;
  const put = (all: Told, words: string, figures: string): void =>
    void (all.get(words) ?? all.set(words, new Set()).get(words)!).add(figures);
  const kind = (view: string): string => view.split(' › ')[0]!.split(' ').slice(0, 2).join(' ');
  const apart = new Set<string>(),
    twice: Told = new Map();
  // Where two kinds of page tell different figures beside the same words, each has a line of its own.
  for (const looks of [[now, behind, opened], [fallen, risen], [later, laterBehind], [calmly], [empty], [before]]) {
    const all: Told = new Map(),
      own: Told = new Map();
    for (const [view, { said }] of looks.flatMap((it) => [...it]))
      for (const { words, figures } of said) {
        put(all, words, figures);
        put(own, `${words} @ ${kind(view)}`, figures);
      }
    for (const [key, figures] of own) {
      const words = key.slice(0, key.lastIndexOf(' @ '));
      if (figures.size < all.get(words)!.size) apart.add(words);
    }
  }
  const told = (...looks: Seen[]): Told => {
    const out: Told = new Map();
    for (const [view, { said }] of looks.flatMap((it) => [...it])) {
      let beside = '',
        seen = new Set<string>();
      for (const { words, figures } of said) {
        if (words !== beside) seen = new Set();
        beside = words;
        put(out, apart.has(words) ? `${words} @ ${kind(view)}` : words, figures);
        if (seen.has(figures)) put(twice, `${view.split(' › ')[0]}: ${words}`, figures);
        seen.add(figures);
      }
    }
    return out;
  };
  const first = told(now, behind, opened),
    same = (a: Set<string>, b?: Set<string>) => a.size === b?.size && [...a].every((it) => b.has(it)),
    other = (all: Told): Told => new Map([...all].filter(([words, figures]) => !same(figures, first.get(words))));
  const of: Record<When, Told> = {
    now: new Map(),
    later: other(told(later, laterBehind)),
    calm: other(told(calmly)),
    empty: other(told(empty)),
    if: other(told(fallen, risen)),
    past: other(told(before)),
  };
  const known = new Map([...twice].map(([key, figures]) => [key, new Set(figures)]));
  const part: Told = new Map();
  for (const onlyKnown of [false, true])
    for (const { seen, when } of partly) {
      const base = new Map([...first, ...of[when]]),
        loose = new Set([...base.values()].flatMap((all) => [...all].flatMap((it) => it.split(' '))));
      for (const [words, all] of told(seen))
        for (const figures of all) {
          const right = base.get(words),
            strange = figures.split(' ').some((it) => MONEY.test(it) && (!loose.has(it) || ZERO.test(it)));
          if (!right?.has(figures) && (onlyKnown ? part.has(words) : right || strange)) put(part, words, figures);
        }
    }
  const rows = (all: ReadonlyMap<string, ReadonlySet<string>>): string =>
    [...all]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([words, figures]) => `${words} → ${[...figures].join(' | ')}`)
      .join('\n');
  const counts = (all: [string, number[]][]): string =>
    all
      .filter(([, each]) => each.some(Boolean))
      .map(([view, each]) => `${view} → ${each.join(' ')}`)
      .join('\n');
  const lists: Record<string, string> = {
    TRUE_NOW: rows(first),
    TRUE_IF: rows(of.if),
    TRUE_THEN: rows(of.past),
    TRUE_LATER: rows(of.later),
    TRUE_CALM: rows(of.calm),
    TRUE_EMPTY: rows(of.empty),
    TRUE_PART: rows(part),
    TWICE: rows(known),
    UNREAD_SIGNS: counts(
      [...opened.keys()].map((view) => [view, partly.map(({ seen }) => (seen.has(view) ? signsIn(seen.get(view)!) : 0))]),
    ),
  };
  const { readFileSync, writeFileSync } = await import('node:fs');
  const file = expect.getState().testPath!;
  let text = readFileSync(file, 'utf8');
  for (const [name, list] of Object.entries(lists)) {
    const start = text.indexOf(`const ${name} = \``) + `const ${name} = \``.length,
      safe = list.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
    text = `${text.slice(0, start)}\n${safe}\n${text.slice(text.indexOf('\n`;', start) + 1)}`;
  }
  writeFileSync(file, text);
}
beforeAll(async () => {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: () => Promise.resolve([]), ready: Promise.resolve(), addEventListener: nothing },
  });
  // The history asks for it at every step, and it was looked for through all of these screens.
  Object.defineProperty(document, 'title', { configurable: true, writable: true, value: '' });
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
  const sheet = document.createElement('canvas');
  const pen = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'canvas'
          ? sheet
          : key === 'measureText'
            ? () => ({ width: 10 })
            : String(key).endsWith('Gradient')
              ? () => ({ addColorStop: nothing })
              : nothing,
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
  // As in a browser, whatever is due at one moment is told in one go: with a timer for each, every one of thousands was drawn by itself.
  // What came of it may still be on its way through a few promises. The clock stands still for that many turns: with 8 some of it came a moment later.
  const BREATHS = 24;
  const breathe = (n: number): void => void (n > 1 && setTimeout(() => breathe(n - 1)));
  const together = (ms: number) => {
    const due = new Map<number, (() => void)[]>();
    return (tell: () => void): void => {
      const at = Date.now() + ms,
        beside = due.get(at);
      if (beside) return void beside.push(tell);
      const all = [tell];
      due.set(at, all);
      setTimeout(() => {
        due.delete(at);
        for (const one of all) one();
        breathe(Math.min(BREATHS, all.length));
      }, ms);
    };
  };
  const measured = together(0);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private on = true;
      constructor(private readonly told: (all: object[]) => void) {}
      observe = (target: Element) =>
        measured(() => this.on && this.told([{ target, contentRect: { width: target.clientWidth, height: target.clientHeight } }]));
      unobserve = nothing;
      disconnect = () => void (this.on = false);
    },
  );
  // Four pictures a second are enough for whoever only reads.
  const picture = together(250);
  const draws = new Set<number>();
  let asks = 0;
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    const id = (asks += 1);
    draws.add(id);
    picture(() => draws.delete(id) && draw(performance.now()));
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => draws.delete(id));
  vi.stubGlobal('isSecureContext', false);
  // Nothing here has a style, and the switch says what the beta's own page does: both are looked for on every draw, in one page of 200 screens.
  const unstyled = new Proxy({}, { get: (_, key) => (key === 'getPropertyValue' ? () => '' : '') }) as CSSStyleDeclaration;
  vi.stubGlobal('getComputedStyle', () => unstyled);
  // Some parts look for what stands in the app's own root, which isn't here: each time they went through all of these screens to find nothing.
  const find = document.querySelector.bind(document);
  document.querySelector = (of: string) => (of.startsWith('#root ') ? null : find(of));
  localStorage.setItem('intafaced:switch:one-line', '1');
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
  w.lose(FILLS[0]!);
  const { openPlug } = await import('./live');
  if (ended) return;
  window.history.replaceState(null, '', `#take=${THEIRS[0]![0]}`);
  const { plug, stop } = openPlug();
  stopFeeds.push(stop);
  const { views, more, times, asked, toldOf } = await screens(plug);
  if (ended) return;
  // A window of the desk looks for the order box through the whole page: here it finds one at once.
  document.body.innerHTML = '<div class="boxes"><i class="ticket"></i></div>';
  const boxes = new Map<string, Element>();
  const mount = async (all: readonly View[]): Promise<void> => {
    await act(async () => {
      for (const [name, draw] of all) {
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
  };
  await mount(views);
  // The door says what waits there once the hand is on it.
  await act(async () =>
    boxes
      .get('glass door')!
      .querySelector('button')!
      .dispatchEvent(new Event('pointerover', { bubbles: true })),
  );
  /** As a new price would: a form asks for the market first, and draws what came of it with the next price. */
  const again = async (all: readonly View[]): Promise<void> => {
    await act(async () => all.forEach((one) => roots[views.indexOf(one)]!.render(one[1]())));
    await quiet();
  };
  /**
   * Every price goes one step up and comes back, the way prices come in the app: there none draws a page from its root, so it reaches only the parts that
   * listen for it.
   */
  const pricesMove = async (): Promise<void> => {
    const up = Object.fromEntries(
      LISTED.map((m) => [m.symbol, { ...tickers.value[m.symbol]!, last: near(m, 1), mark: near(m, 1), index: near(m, 1) }]),
    );
    for (const value of [up, tickers.value]) await act(async () => w.tell('The prices could not be read.', { ...tickers, value }));
  };
  /** `half`: every third question, in turn, for a state that much stands in already. */
  let turn = 0;
  const look = (half = false): Seen => {
    const seen = new Map([...boxes].map(([name, box]) => [name, readFrom(box)]));
    turn += 1;
    for (const question of QUESTIONS.filter((_, i) => !half || i % 3 === turn % 3)) {
      const told = asked(plug, question, false) ?? toldOf(plug, question),
        texts: string[] = [];
      for (const text of told ? [told.title, ...told.lines.flatMap((it) => [it.words, it.text]), told.topic?.text, told.foot] : [])
        if (text) texts.push(String(text));
      seen.set(`asked ${question}`, readFrom(texts));
    }
    return seen;
  };
  const missing = async (all: readonly Missing[], whole: () => readonly Seen[], when: When = 'now'): Promise<void> => {
    for (const one of all) {
      await act(async () => w.lose(one));
      await quiet();
      partly.push({ missing: `${when} ${JSON.stringify(one)}`, seen: look(all !== FILLS), whole, when });
    }
  };
  const read = async (ms: number): Promise<Seen> => {
    await act(async () => w.lose({}));
    await quiet(ms);
    await pricesMove();
    await again(views);
    await quiet(ms);
    for (let i = 0; i < 3; i++) {
      const waits = views.filter(([name]) => boxes.get(name)!.textContent!.match(/Reading (the market|what this trade holds)/));
      if (waits.length) await pricesMove();
      await again(waits);
    }
    return look();
  };
  await missing(FILLS, () => [now]);
  now = await read(4000);
  const goTo = async (moment: Moment): Promise<Seen> => {
    await act(async () => times.line.put(moment, true));
    await quiet(700);
    return look();
  };
  fallen = await goTo({ is: 'if', move: -0.1, typed: true });
  await missing(MOMENTS, () => [now, fallen], 'if');
  await act(async () => w.lose({}));
  risen = await goTo({ is: 'if', move: 0.14, typed: true });
  before = await goTo({ is: 'then', t: Date.now() - 2 * DAY * MINUTE });
  await act(async () => w.lose({}));
  await act(async () => times.line.put({ is: 'now' }, true));
  await quiet(700);
  views.push(...more);
  await mount(more);
  // What lies behind a tab, a fold or a choice of a form. Nothing is sent by it: that takes a review, and no service answers here.
  const presses = async (rounds: number, on: RegExp, into: typeof behind): Promise<void> => {
    const idle = new Set<string>(),
      pressed = new Set<string>();
    for (let round = 0; round < rounds; round++) {
      const turn: { name: string; box: Element; said: string; id: string; was: string; one: HTMLElement }[] = [];
      for (const [name, box] of boxes) {
        // A form has the most to choose from.
        if (!on.test(name) || (round > 9 && !/ ticket /.test(name) && !LISTS.test(name))) continue;
        const product = name.split(' ')[0]!;
        for (const one of pressable(box)) {
          const said = calledAs(one),
            id = `${LISTS.test(name) ? name : product} ${DAYS.test(said) ? 'day' : said}`;
          if (pressed.has(name + said) || idle.has(id) || NEVER.test(said)) continue;
          pressed.add(name + said);
          // The spans of a chart are the same on every page.
          if (SPAN.test(said) || DAYS.test(said)) idle.add(id);
          turn.push({ name, box, said, id, was: box.textContent!, one });
          break;
        }
      }
      if (!turn.length) break;
      await act(async () => turn.forEach(({ one }) => one.click()));
      // A page behind a press, or the answer to it, may still be on its way, and how long that takes is the machine's: nobody looks before it is there, or
      // the next press would be taken for what this one did.
      for (let i = 0; i < 5 && (i === 0 || turn.some(({ box }) => box.textContent!.includes('Opening…'))); i++)
        await act(async () => vi.dynamicImportSettled());
      for (const { name, box, said, id, was } of turn)
        // What does nothing here does nothing on the next page either.
        if (box.textContent === was) idle.add(id);
        else into.set(`${name} › ${said}`, readFrom(box));
    }
  };
  await presses(14, /./, behind);
  // These on Home are pressed whatever else stands there: which buttons still had a round left hung on how a price was written. The list of all markets is
  // measured, and so has its columns, only once time goes by while it lies in front: it is left there, and typing an amount below lets time go by.
  for (const [name, stops] of HOME_STOPS) {
    const box = boxes.get(name)!;
    for (const stop of stops) {
      const one = [...box.querySelectorAll('button')].find((it) => stop.test(calledAs(it)));
      if (!one) throw new Error(`${name} has nothing to press that is called ${stop}`);
      await act(async () => one.click());
      await act(async () => vi.dynamicImportSettled());
      behind.set(`${name} › ${calledAs(one)}`, readFrom(box));
    }
  }
  // What a form says of an amount, as it is typed.
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  for (const amount of ['60', '1.2']) {
    await act(async () => {
      for (const [name, box] of boxes) {
        const one = [...box.querySelectorAll('input')].find(
          (it) =>
            !it.disabled &&
            // The last pick of a margin stands in its field, and somebody types over it.
            (it.value === '' || it.value === '60' || name.startsWith('phone margin ')) &&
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
  // Where the field is a search, it would put another page in the place of this one.
  const SEARCHES = / (home|whole|markets|book|watchlist)/;
  const fields = (at: number): (readonly [string, HTMLInputElement])[] =>
    [...boxes].flatMap(([name, box]) => {
      const one = SEARCHES.test(name) ? undefined : box.querySelectorAll('input')[at];
      return one ? [[name, one] as const] : [];
    });
  // The phone measures its window for a keyboard as soon as a field is chosen, and here it has neither.
  document.body.addEventListener('focusin', (e) => e.stopPropagation());
  // And what it says beside the other fields, once one of them is chosen.
  for (const at of [1, 2]) {
    const all = fields(at);
    await act(async () => all.forEach(([, one]) => one.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))));
    await quiet();
    for (const [name] of all) behind.set(`${name} › field ${at}`, readFrom(boxes.get(name)!));
  }
  opened = look();
  await missing(LOSES, () => [now, opened]);
  await act(async () => roots.splice(-more.length).forEach((root) => root.unmount()));
  for (const [name] of views.splice(-more.length)) boxes.delete(name);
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
      await quiet(700);
      partly.push({ missing: `new ${when} ${JSON.stringify(one)}`, seen: look(true), whole, when });
    }
  };
  // The page writes that down as it is left.
  window.dispatchEvent(new Event('pagehide'));
  const kept = Object.entries(localStorage);
  /** Somebody comes back: their own page remembers what they saw, so it stands at once and is told as what it was. */
  const back = async (kept: [string, unknown][], one: Missing, whole: () => readonly Seen[], when: When): Promise<void> => {
    await enter('bo', `0x${'b0'.repeat(20)}`);
    w.lose(one);
    for (const [name, value] of kept) localStorage.setItem(name, String(value));
    await enter('ann', ME);
    partly.push({ missing: `back ${when} ${JSON.stringify(one)}`, seen: look(true), whole, when });
  };
  await comes(NEW, () => [now, opened]);
  for (const one of BACK) await back(kept, one, () => [now, opened], 'now');
  w.lose({});
  await act(async () => badHour());
  later = await read(4500);
  // All of it stops answering: what was read stands, and after a while it says of when it is.
  await act(async () => w.lose(SILENT));
  await quiet(12_000);
  await missing([SILENT], () => [later], 'later');
  await act(async () => w.lose({}));
  await quiet(1000);
  await presses(5, /(activity|trades|money|coins|home|coin)\b/, laterBehind);
  await comes(LATER, () => [later], 'later');
  await act(async () => withGaps());
  await missing([{}], () => [later], 'later');
  // For them without the one line that is still being tried out, as everybody has it who didn’t ask for it.
  localStorage.setItem('intafaced:switch:one-line', '0');
  await act(async () => calm());
  await comes(CALM_NEW, () => [calmly], 'calm');
  w.lose({});
  await enter('ann', ME);
  // As long as for the others: the engine looks at each market every four seconds, and a form drawn before that look still tells what was there before.
  calmly = await read(4000);
  await act(async () => nothingYet());
  await comes(EMPTY_NEW, () => [empty], 'empty');
  empty = await read(2000);
  if (process.env.TOLD === 'write') await writeAgain();
  await act(unmount);
}, 180_000);
afterAll(async () => {
  ended = true;
  try {
    unmount();
  } finally {
    // A final history read can have queued a microtask that still calls requestAnimationFrame.
    await new Promise<void>((done) => setImmediate(done));
    vi.useRealTimers();
  }
});

// Catches: "Valid for 25s" on a slow machine and 26 on a fast one (#22724).
it('lets no time go by while something is being drawn, however slow the machine is', async () => {
  const from = Date.now();
  let drawnAt = 0;
  const draw = (turns: number): void => void setImmediate(() => (turns ? draw(turns - 1) : (drawnAt = Date.now())));
  const all = [setTimeout(() => draw(2_000), 100), ...Array.from({ length: 50 }, (_, i) => setTimeout(nothing, 101 + i))];
  // The screens have gone by now, and `act` refuses to go on without them. Nothing of them is drawn here.
  ended = false;
  try {
    await quiet(400);
  } finally {
    ended = true;
    all.forEach(clearTimeout);
  }
  expect([drawnAt - from, Date.now() - from]).toEqual([100, 400]);
});
// Catches: a walk that ends elsewhere because a price is written with another digit, and so no longer opens what it opened: #19802 took the list of all
// markets on Home out of these laws that way, and they stayed green.
it('calls a button the same whatever digits its figures have, and gets to the list of all markets on Home', () => {
  const called = (...texts: string[]): string => {
    const one = document.createElement('button');
    for (const text of texts) one.appendChild(document.createElement('span')).textContent = text;
    return calledAs(one);
  };
  expect(called('Alert · ETH', '3,400', '8.7%')).toBe(called('Alert · ETH', '3,400.0', '8.7%'));
  expect(called('SOL you own, stop loss', '133.7', '−$109.84', '11.6%')).toBe(called('SOL you own, stop loss', '133.70', '−$9.8', '1%'));
  expect(called('Buy', '5', '2,911.6', '6.9%')).toBe(called('Buy', '0.83', '2,911', '16%'));
  expect(called('AAVE', '$190K', 'traded', '3')).toBe(called('AAVE', '$913', 'traded', '12'));
  const { said } = opened.get('glass home')!;
  // The row of each tells its price and its day at least. XRP has no longer past here.
  const rowOf = (coin: string): Set<string> => new Set(said.flatMap(({ words, figures }) => (words === coin ? [figures] : [])));
  expect([...new Set(LISTED.map(({ symbol }) => symbol.split('-')[0]!))].filter((coin) => rowOf(coin).size < 2)).toEqual([]);
});

// Catches: a figure from another source than the one beside it, a wrong sign, a figure before fees where it says after, a lost digit, on any screen of the
// glass, the desk, the phone or the columns, or in an answer; types can't tell one amount from another, and each screen's own test sees only that screen.
it('tells no figure that the account doesn’t explain: now, with every price lower or higher, and two days ago', () => {
  expect([...broken]).toEqual([]);
  // Whoever renames words here needs no new line above. But a law that finds hardly any of its words has gone blind.
  const seen = new Set([...now.values()].flatMap(({ said }) => said.map((it) => it.words)));
  expect([...NOW.keys()].filter((it) => !seen.has(it.split(' @ ')[0]!)).length).toBeLessThan(NOW.size / 4);
  expect(
    [...now].filter(([, { lines }]) => lines.some((it) => /^Reading (the market|what this trade holds)/.test(it))).map(([view]) => view),
  ).toEqual([]);
  expect(untrue(now, NOW), HOW).toEqual([]);
  expect(untrue(behind, NOW), HOW).toEqual([]);
  expect(untrue(opened, NOW), HOW).toEqual([]);
  expect(untrue(later, LATER_ON), HOW).toEqual([]);
  expect(untrue(laterBehind, LATER_ON), HOW).toEqual([]);
  expect(untrue(calmly, CALM), HOW).toEqual([]);
  expect(untrue(empty, EMPTY_ONE), HOW).toEqual([]);
  expect(untrue(fallen, IF), HOW).toEqual([]);
  expect(untrue(risen, IF), HOW).toEqual([]);
  expect(untrue(before, THEN), HOW).toEqual([]);
});

// Catches: a part told as the whole, or an old or empty value told as an amount, while a page fills or after a part of it stopped answering; the schemas hold
// what a service answers, never what a screen makes of no answer.
it('tells no other figure while something isn’t read', () => {
  const truth = { now: NOW, if: IF, past: THEN, later: LATER_ON, calm: CALM, empty: EMPTY_ONE };
  expect(
    partly.flatMap((one) => untrue(one.seen, truth[one.when], PART).map((it) => `${one.missing}: ${it}`)),
    HOW,
  ).toEqual([]);
});

// Catches: "none", "no orders", "$0", "set one" or "every trade has its stop loss" on a screen that hasn't read it, or couldn't; #19364, #19366,
// #19506 and #19572 stood in the app when this was written, with every other test green.
it('never says that there is nothing, or that all is well, because something isn’t read', () => {
  expect(partly.flatMap((one) => early(one).map((it) => `${one.missing}: ${it}`))).toEqual([]);
});

// Catches: an end that a trade never had, such as "liquidated" for one of which nobody knows how it ended; the words for each end are strings like any other.
it('tells nobody that a trade was liquidated: here none ever was', () => {
  const told = [now, opened, before, later, calmly, empty, ...partly.map(({ seen }) => seen)].flatMap((seen) =>
    [...seen].flatMap(([view, { lines }]) =>
      lines.filter((it) => /\b(was|were|got|been|is)? ?liquidated[.)]?$/i.test(it)).map((it) => `${view}: “${it}”`),
    ),
  );
  expect([...new Set(told)].filter((it) => !/(can|would) be liquidated\.?”$/.test(it))).toEqual([]);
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
  expect(silent, HOW).toEqual([]);
});

// Catches: a figure that is read and yet left out, as when a service's answer no longer fits: no other law sees a dash, for it tells nothing.
it('has no dash beside words that have a figure, once all is read', () => {
  const wrong: string[] = [];
  for (const [look, truth] of [
    [now, NOW],
    [opened, NOW],
    [behind, NOW],
    [later, LATER_ON],
    [laterBehind, LATER_ON],
    [calmly, CALM],
    [empty, EMPTY_ONE],
  ] as const)
    for (const [view, { said, dashed }] of look)
      for (const words of dashed) {
        const page = view.split(' › ')[0]!,
          figures = truth.get(`${words} @ ${page.split(' ', 2).join(' ')}`) ?? truth.get(words);
        // With a figure beside it the dash is only a part of what stands there.
        if (!figures || said.some((it) => it.words === words)) continue;
        if (!MAY_DASH.some(([where, what]) => where.test(page) && what.test(words)))
          wrong.push(`${view}: “${words}” has a dash; true there: ${[...figures].join(' | ')}`);
      }
  expect([...new Set(wrong)]).toEqual([]);
});
