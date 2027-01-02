// @vitest-environment happy-dom
/**
 * Every button does what it says, on every screen of the four products. No test here is about one button: each law presses whatever stands on a screen
 * and reads from its own words where it has to lead. A new screen joins with one line in `SCREENS`, a new word in `MEANS`. TEST figures.
 */
import * as React from 'react';
import { useMemo, useState, type JSX, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cell } from './live/cell.ts';
import type { Account, Bill, Draft, Known, Market, Order, Plug, Position, Quote, Reviewed, Trade, Holding, Dec } from './plug.ts';
import type { Asset, Figures, SwapAsk } from './plug/markets.ts';
import type { Day, Drawn, Line, Money, Move, Place, Statement, Way, Year } from './plug/money.ts';
import { midnight, monday } from './ui/glass/activity-look.ts';
import type { Deal } from './plug/deal.ts';
import type { Line as OneLine, LinePress, Moment } from './plug/lines.ts';
import type { Finding } from './plug/reading.ts';
import type { ReplayDecision, ReplayScenarioPublic } from './plug/replay.ts';
import type { SharedTrade } from './plug/shared.ts';
import type { Page } from './ui/columns/trail.ts';
import { ColIs, HouseIs, type House } from './ui/columns/kit.tsx';
import { Called } from './ui/columns/called.tsx';
import { GoIs, ReadSum } from './ui/glass/read-told.tsx';
import { TenRoom, type TenPart } from './ui/phone/ten/way.ts';
import { agreedAs, AT_ONCE_MOST } from './base/at-once.ts';
import { FIRST, askAgain, doneRecorded, takeOver } from './base/recorded.ts';
import { PageOf } from './ui/columns/pages.tsx';
import { Yours, Moves } from './ui/columns/coin.tsx';
import { Stage } from './ui/glass/stage.tsx';
import { GlassHome } from './ui/glass/home.tsx';
import { openSize, pageSize } from './base/size.ts';
import { tellHere } from './base/tell-here.ts';
import { MarketsRoom } from './ui/glass/markets.tsx';
import { MoneyRoom } from './ui/glass/money.tsx';
import { ActivityRoom } from './ui/glass/activity.tsx';
import { Tuner } from './ui/glass/tuner.tsx';
import { PhoneHome } from './ui/phone/home.tsx';
import { MarketsRoom as PhoneMarkets } from './ui/phone/room-markets.tsx';
import { MoneyRoom as PhoneMoney } from './ui/phone/room-money.tsx';
import { ActivityRoom as PhoneActivity } from './ui/phone/room-activity.tsx';
import { Opens, type Any } from './ui/phone/opens.ts';
import { moreSheetsHere, SheetIs } from './ui/phone/sheet.tsx';
import { ProForm } from './ui/phone/pro-way.ts';
import { There, ThereActs, makeSpot } from './ui/phone/there.tsx';
import { Line as Through, momentAt, rangeOf, spanOf } from './ui/sheet/moment.ts';
import Glass from './ui/glass/index.tsx';
import Phone from './ui/phone/index.tsx';

import { Times } from './ui/columns/times.tsx';
import { Engine, Shell, useAccountScope } from './ui/desk/core.tsx';
import { LastOrders, LastPositions } from './ui/desk/parts/LastVisit.tsx';
import { Flow } from './ui/desk/parts/Book.tsx';
import { Lists } from './ui/desk/parts/Lists.tsx';
import Desktop from './ui/desk/index.tsx';
import { Head } from './ui/columns/pieces.tsx';
import { parts } from './ui/desk/parts/index.ts';
import { Guard } from './ui/columns/guard.tsx';
import { Waits } from './ui/columns/later.tsx';
import { Bench } from './ui/desk/boxes/Boxes.tsx';
import { TicketOptions } from './ui/desk/Settings.tsx';
import { Keys as OwnKeys } from './ui/desk/Workspace.tsx';
import { FirstSteps } from './ui/desk/FirstTrade.tsx';
import { extrasHere } from './ui/desk/parts/Ticket.tsx';
import { Edit, EditMargin, PastReceipt, Risk } from './ui/desk/Review.tsx';
import { Share, SharedTrade as TheirTrade } from './ui/desk/parts/Shared.tsx';
import { TradeReceipt } from './ui/desk/after/SaidWas.tsx';
import { LastTrade } from './ui/desk/after/Line.tsx';
import { Guarded } from './ui/desk/Guards.tsx';
import { Laddered } from './ui/desk/Laddered.tsx';
import { LeftToday, Moved } from './ui/desk/Moved.tsx';
import { TicketLink } from './ui/desk/Link.tsx';
import { PriceFrom } from './ui/desk/PriceFrom.tsx';
import { MovingStop } from './ui/desk/parts/StopKeys.tsx';
import { FrameContext, HandsContext, type Hands } from './ui/desk/parts.ts';
import { RecordedContext, type RecordedDesk } from './ui/desk/recorded/now.ts';
import { RecordedBar } from './ui/desk/recorded/Bar.tsx';
import { Decide } from './ui/desk/recorded/Decide.tsx';
import { Rungs } from './ui/desk/recorded/Rungs.tsx';

// What the app fetches at the first press is here from the start, so no law waits for a file on a busy machine.
import './ui/glass/found.tsx';
import './ui/glass/home-detail.tsx';
import './ui/glass/stage-told.ts';
import './ui/you/room.tsx';
import './ui/phone/finds.tsx';
import './ui/phone/sheet-more.tsx';
import './ui/phone/ten/room.tsx';
import './base/command/voice.ts';
import './ui/desk/Commands.tsx';
import './ui/desk/parts/History.tsx';
import './ui/desk/parts/Scanner.tsx';
import './ui/desk/parts/ContextPanels.tsx';
import './ui/desk/parts/FlowTools.tsx';
import './ui/desk/parts/PortfolioRisk.tsx';
import './ui/desk/parts/Shared.tsx';
import './ui/desk/parts/LookOnly.tsx';
import './ui/desk/after/Away.tsx';
import './ui/desk/recorded/Hour.tsx';

// The app as people get it: React without the checks it has for whoever writes the app, which would take half of the time here.
const waits = vi.hoisted(() => {
  process.env['NODE_ENV'] = 'production';
  const later = setImmediate,
    waits = { open: 0, turn: () => new Promise<void>((then) => void later(() => then())) };
  // What React puts off is counted, so a law goes on exactly when all of it is done.
  globalThis.setImmediate = ((does: (...x: unknown[]) => void, ...x: unknown[]) => {
    waits.open++;
    return later(() => {
      waits.open--;
      does(...x);
    });
  }) as typeof setImmediate;
  return waits;
});
// React checks and describes every element it makes for whoever writes the app. Here a million are made, and what is drawn is the same without that.
vi.mock('react/jsx-dev-runtime', async () => {
  const { Fragment } = await import('react');
  const element = Symbol.for('react.transitional.element'),
    checked = { validated: 1 };
  const jsxDEV = (type: unknown, given: Record<string, unknown>, key?: unknown): object => {
    let props = given;
    if ('key' in given) {
      const { key: own, ...rest } = given;
      key = own;
      props = rest;
    }
    const { ref = null } = props;
    return {
      $$typeof: element,
      type,
      key: key === undefined ? null : String(key),
      props,
      ref,
      _owner: null,
      _store: checked,
      _debugInfo: null,
      _debugStack: null,
      _debugTask: null,
    };
  };
  return { Fragment, jsxDEV };
});
/** Does it, and goes on once the page shows all that came of it. */
function act<T>(does: () => Promise<T>): Promise<T>;
function act(does: () => void): void;
function act(does: () => unknown): unknown {
  let got: unknown;
  flushSync(() => void (got = does()));
  if (!(got instanceof Promise)) return undefined;
  return got.then(async (is: unknown) => {
    // Whatever was promised comes first.
    await new Promise<void>((then) => process.nextTick(then));
    while (waits.open) await waits.turn();
    return is;
  });
}
const NOW = Date.UTC(2026, 11, 24, 12),
  HOUR = 3_600_000;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: NOW });

const COINS = [
  ['BTC', 'Bitcoin', '60000'],
  ['ETH', 'Ether', '3000'],
  ['SOL', 'Solana', '150'],
  ['DOGE', 'Dogecoin', '0.2'],
] as const;
/** What only a large account has. */
const MORE = ['AAVE', 'AVAX', 'LINK', 'LTC', 'NEAR', 'OP', 'DOT', 'UNI', 'ATOM', 'ARB'].map((id) => [id, `The ${id}`, '40'] as const);
const marketOf = ([base, name, at]: readonly [string, string, string]): Market[] =>
  (['perp', 'spot'] as const).map((kind) =>
    partial<Market>({
      id: base + (kind === 'perp' ? '-PERP' : '-USDC'),
      base,
      name,
      kind,
      open: true,
      closed: null,
      group: 'crypto',
      quote: 'USDC',
      maxLeverage: 20,
      minValue: '10',
      sizeStep: '0.0001',
      priceStep: () => (at === '0.2' ? '0.0001' : '0.1'),
    }),
  );
const markets = COINS.flatMap(marketOf),
  allMarkets = [...COINS, ...MORE].flatMap(marketOf);
const assetOf = ([id, name]: readonly [string, string, string]): Asset => ({
  id,
  symbol: id,
  name,
  group: 'crypto',
  main: id === 'SOL' ? 'SOL-USDC' : `${id}-PERP`,
  markets: [`${id}-PERP`, `${id}-USDC`],
  own: `${id}-USDC`,
  future: `${id}-PERP`,
  about: null,
});
const assets = COINS.map(assetOf);
const priceOf = (m: string) => [...COINS, ...MORE].find(([c]) => m.startsWith(c))?.[2] ?? '40';
/** Another price for every step from the one of now. */
const stepped = (m: string, n: number): Dec => String((Number(priceOf(m)) * (1000 + n)) / 1000);
const quotes = Object.fromEntries(
  allMarkets.map((m, i) => [
    m.id,
    partial<Quote>({
      mark: priceOf(m.id),
      last: priceOf(m.id),
      index: priceOf(m.id),
      bid: null,
      ask: null,
      change24h: ['0.01', '-0.02', '0.03', '-0.04'][(i >> 1) % 4]!,
      high24h: null,
      low24h: null,
      volume24h: String(9_000_000 - i * 1000),
      openInterest: '5',
      funding: null,
    }),
  ]),
);
const position = (base: string, side: 'long' | 'short', more: Partial<Position> = {}): Position =>
  partial<Position>({
    market: `${base}-PERP`,
    side,
    size: '2',
    entry: priceOf(base),
    mark: priceOf(base),
    value: '500',
    profit: '5',
    cents: '5',
    share: '0.01',
    margin: '50',
    leverage: '5',
    marginMode: 'cross',
    liquidation: null,
    noLiquidation: true,
    room: null,
    stop: null,
    target: null,
    guards: [],
    guardsRead: 'known',
    paid: { fees: '1', funding: '0' },
    openedAt: NOW - HOUR,
    day: '3',
    carry: null,
    ...more,
  });
const exit = (orderId: string, trigger: Dec, result: Dec) => ({ orderId, trigger, result, open: result });
const positions = [
  position('BTC', 'long', { stop: exit('s1', '55000', '-7'), target: exit('t1', '70000', '9') }),
  position('ETH', 'short'),
];
const order = (id: string, base: string, price: string, side: 'buy' | 'sell' = 'buy'): Order => ({
  id,
  market: `${base}-PERP`,
  side,
  kind: 'limit',
  size: '1',
  filled: '0',
  price,
  trigger: null,
  closesOnly: false,
  at: NOW - HOUR,
  role: 'entry',
});
const orders = [
  order('o1', 'BTC', '51000'),
  order('o2', 'BTC', '52000'),
  order('o3', 'SOL', '111'),
  order('o4', 'BTC', '53000'),
  order('o5', 'ETH', '2222', 'sell'),
];
const holding = (asset: string, where: Holding['where'], value: string): Holding => ({
  asset,
  name: [...COINS, ...MORE].find(([c]) => c === asset)?.[1] ?? 'US dollars',
  amount: '1',
  price: value,
  value,
  cents: value,
  change24h: '0.01',
  where,
  day: '1',
});
const holdings = [
  holding('USDC', 'trading', '1000'),
  { ...holding('ETH', 'trading', '3000'), free: '1' },
  { ...holding('SOL', 'trading', '150'), free: '1' },
  holding('BTC', 'wallet', '60000'),
  holding('DOGE', 'wallet', '20'),
  { ...holding('USDC', 'wallet', '70'), aside: true as const },
];
const trade = (id: string, base: string, ago: number, result: string): Trade => ({
  id,
  market: `${base}-PERP`,
  side: 'long',
  size: '1',
  entry: priceOf(base),
  exit: priceOf(base),
  openedAt: NOW - (ago + 1) * HOUR,
  closedAt: NOW - ago * HOUR,
  result,
  ended: 'by hand',
});
const trades = [trade('c1', 'SOL', 2, '21'), trade('c4', 'ETH', 5, '24'), trade('c2', 'BTC', 30, '-22'), trade('c3', 'DOGE', 60, '23')];
const line = (id: string, base: string | null, words: string, ago: number, more: Partial<Line> = {}): Line =>
  partial<Line>({
    id,
    at: NOW - ago * HOUR,
    what: base ? 'trade' : 'deposit',
    words,
    market: base && `${base}-PERP`,
    amount: '1',
    effect: '1',
    state: 'done',
    more: null,
    asset: 'USDC',
    fee: '0',
    where: 'trading',
    ...more,
  });
const bills: readonly Bill[] = [
  { id: 'b1', name: 'Rent', amount: '900', dueDays: 9 },
  { id: 'b2', name: 'Phone bill', amount: '30', dueDays: 3 },
];
const lines = [
  line('l1', 'SOL', 'SOL long closed', 2, { trade: 'c1' }),
  line('l8', 'ETH', 'ETH long closed', 5, { trade: 'c4' }),
  line('l2', 'BTC', 'BTC long closed', 30, { trade: 'c2' }),
  line('l3', null, 'Dollars came in', 40, { move: 'm3' }),
  line('l5', 'BTC', 'BTC funding', 41, { what: 'funding' }),
  line('l6', 'ETH', 'ETH funding', 42, { what: 'funding' }),
  line('l7', null, 'More dollars came in', 43, { move: 'm2' }),
  line('l4', 'DOGE', 'DOGE long closed', 60, { trade: 'c3' }),
  line('l9', null, 'Lunch for Grace', 70, { what: 'withdrawal' }),
  line('l10', null, 'Dinner for Grace', 71, { what: 'withdrawal' }),
];
const move = (id: string, words: string, amount: Dec, state: Move['state']): Move =>
  partial<Move>({
    id,
    kind: 'move',
    words,
    asset: 'USDC',
    amount,
    fee: '0',
    arrives: amount,
    from: { where: 'trading' },
    to: { where: 'wallet' },
    startedAt: NOW - HOUR,
    endedAt: state === 'arrived' ? NOW : null,
    state,
    late: false,
    now: { where: 'on its way', words },
    steps: [],
    expected: null,
    needs: null,
    problem: null,
    canStop: false,
    proof: null,
  });
const asks = (id: string, amount: Dec, what: 'code' | 'signature' | 'go on'): Move => ({
  ...move(id, `Asks for a ${what}`, amount, 'moving'),
  needs: { what, words: 'It waits for you', until: null },
});
const moves = [
  { ...move('m1', 'The first', '25', 'moving'), canStop: true },
  move('m2', 'The second', '35', 'moving'),
  asks('m3', '45', 'code'),
  asks('m4', '55', 'go on'),
  asks('m5', '65', 'signature'),
];
const place = (where: Place['where'], name: string, value: string): Place => ({
  where,
  name,
  keptBy: '',
  address: null,
  value,
  mayLeave: value,
  stuck: [],
  read: 'known',
  at: NOW,
});
const way = (from: Way['from'], to: Way['to']): Way =>
  partial<Way>({
    id: `${from}-${to}`,
    from,
    to,
    asset: 'USDC',
    most: '100',
    least: '1',
    fee: '0',
    feeWords: 'Free',
    takes: 60,
    needs: [],
    legs: 1,
    off: null,
    dangers: [],
  });
const figures = partial<Figures>({
  day: '0.01',
  week: '0.02',
  month: '0.03',
  quarter: '0.04',
  usual: '0.01',
  times: '2',
  volume: '1000000',
  interest: '1000',
  carry: null,
  like: null,
  listed: null,
  top: null,
  range: null,
  leverage: 20,
  counts: true,
});
/** Five weeks of days, each with its own result, so that no two weeks read alike. */
const day = (ago: number): Day => {
  const n = String(200 - ago);
  return { at: midnight(NOW) - ago * 24 * HOUR, closed: n, funding: '0', fees: '0', booked: n, cents: n, soFar: n, won: 1, lost: 0 };
};
const days = Array.from({ length: 36 }, (_, i) => day(35 - i));
const weeks = days.filter((d) => monday(d.at) === d.at);
/**
 * What the account says at first, before `answer()` brings the truth. `loading`: nothing yet. `another`: every list is another one, in another order and
 * one shorter, as after a trade or on another device. Null: the truth from the start.
 */
let first: 'loading' | 'another' | null = null;
let late: (() => void)[] = [];
const answer = (): void => {
  first = null;
  for (const come of late.splice(0)) come();
};
const live = <T,>(value: T) => {
  if (!first || (first === 'another' && !(Array.isArray(value) && value.length > 1))) return cell<T>(known(value));
  const c = cell<T>(first === 'loading' ? { is: 'loading' } : known((value as readonly unknown[]).slice(1).reverse() as T));
  late.push(() => c.set(known(value)));
  return c;
};
/** The same question gives the same feed, as in the app. */
const once = <T,>(ask: (key: string) => T) => {
  const all = new Map<string, T>();
  return (key: unknown = ''): T => {
    const k = String(key);
    if (!all.has(k)) all.set(k, ask(k));
    return all.get(k)!;
  };
};
const short = { equity: '1000', free: '500', marginUsed: '0', gross: '0' };
const empty = { in: '0', out: '0', closed: '1', funding: '0', fees: '0', earned: '1', net: '1', lines: lines.length };
const account = partial<Account>({
  equity: '1000',
  free: '500',
  withdrawable: '400',
  marginUsed: '100',
  openProfit: '10',
  everything: '64170',
  hasPlacedOrder: true,
});
const sizeOf = (d: Draft): Dec | undefined =>
  'size' in d && d.size && typeof d.size === 'object' && 'amount' in d.size ? d.size.amount : undefined;
const calls: string[] = [];
/** Somebody else's trade, and the order that taking it would be. */
const theirs: SharedTrade = {
  market: 'ETH-PERP',
  side: 'long',
  onRecord: true,
  openedAt: NOW - HOUR,
  closedAt: null,
  size: '1',
  entry: '3000',
  exit: null,
  result: null,
  afterFees: true,
  since: null,
  stop: { price: '2900', part: null, late: false },
  target: null,
  gotOut: false,
  taking: { is: 'open', worst: '3100', needsStop: false },
};
const TAKEN = {
  do: 'open',
  market: 'ETH-PERP',
  side: 'long',
  kind: 'market',
  size: { in: 'quote', amount: '50' },
  leverage: '2',
  marginMode: 'cross',
} as Draft;
const figure = {
  start: '1',
  in: '2',
  out: '3',
  trading: '4',
  coins: '5',
  funding: '6',
  fees: '7',
  end: '8',
  closed: '9',
  booked: '1',
  won: 1,
  lost: 1,
};
function plugOf(): Plug {
  const parts = once((k) => {
    const { id, what, text, market } = JSON.parse(k) as { id?: string; what?: string; text?: string; market?: string };
    const some = lines.filter(
      (l) =>
        (!id || l.id === id) &&
        (!what ||
          what === 'all' ||
          l.what === (what === 'trades' ? 'trade' : what === 'money' ? (l.what === 'withdrawal' ? l.what : 'deposit') : what)) &&
        (!market || l.market === market) &&
        (!text || l.words.toLowerCase().includes(text)),
    );
    return {
      ...live({
        lines: some,
        sums: empty,
        gaps: id ? [] : ['What a deposit cost isn’t known', 'What came before June isn’t here'],
        more: false,
      }),
      older: async () => false,
    };
  });
  const activityOf = ({ id, what, text, market }: { id?: string; what?: string; text?: string; market?: string } = {}) =>
    parts(JSON.stringify({ id, what, text: text?.toLowerCase(), market })) as never;
  const owed = live(bills),
    bills_ = {
      ...owed,
      set: (next: readonly Bill[]) => {
        // They stay for the next press: with one left “the first” and “this one” are the same.
        calls.push(`bills ${next.map((b) => b.name).join(', ')}`);
      },
    };
  const dealOf = once((k): ReturnType<NonNullable<Plug['deal']>> => {
    const [market, id] = k.split(' ') as [string, string],
      t = trades.find((x) => x.id === id);
    return live<Deal>({
      id,
      market,
      side: 'long',
      is: t ? 'closed' : 'open',
      openedAt: t?.openedAt ?? NOW - HOUR,
      closedAt: t?.closedAt ?? null,
      size: '2',
      open: t ? '0' : '2',
      entry: priceOf(market),
      exit: t ? priceOf(market) : null,
      made: t?.result ?? '0',
      fees: '0',
      funding: '0',
      net: t?.result ?? '0',
      steps: [],
      fills: [],
      asks: false,
      gaps: [],
    });
  });
  const linkTo = once((market) => live(`https://trade.example/${market}`));
  const fields: Partial<Plug> = {
    who: live({ as: 'person', name: 'Ada', blocked: null }),
    markets: live(markets),
    noticeScope: live('mine'),
    quotes: live(quotes),
    positions: live(positions),
    orders: live(orders),
    holds: live([]),
    told: live([]),
    holdings: live(holdings),
    dangers: live([]),
    fills: live([]),
    trades: live(trades),
    owned: live([
      {
        market: 'DOGE-USDC',
        asset: 'DOGE',
        size: '100',
        value: '20',
        cost: '0.1',
        stop: exit('s9', '0.15', '-1'),
        target: exit('t9', '0.3', '1'),
        stopsRead: 'known',
      },
    ] as never),
    account: live(account),
    watchlist: { ...live(['BTC-PERP', 'SOL-PERP']), set: () => undefined },
    quote: once((m) => live(quotes[m]!)),
    book: once((m) =>
      live({
        bids: [1, 2, 3].map((n) => ({ price: stepped(m, -n), size: String(n) })),
        asks: [1, 2, 3].map((n) => ({ price: stepped(m, n), size: String(n + 3) })),
      }),
    ),
    prints: once((m) =>
      live(
        [4, 5, -4].map(
          (n) => ({ id: `p${n}`, at: NOW - n * 1000 - 9000, price: stepped(m, n), size: '1', side: n > 0 ? 'buy' : 'sell' }) as const,
        ),
      ),
    ),
    bills: bills_,
    deal: (market, id) => dealOf(`${market} ${id ?? 'now'}`),
    candles: once(() => ({ ...live([]), older: async () => false })),
    seen: partial<NonNullable<Plug['seen']>>({
      account: live(account),
      holdings: live(holdings),
      activity: live<Drawn>({ days, weeks, trades, untold: [], lines, more: false, gaps: [] }),
    }),
    say: (line: string) => ({ draft: /^close half/i.test(line) ? HALF : null, parts: [], problems: [], next: [] }),
    // Every order here can be looked at, and none is ever sent.
    review: async (draft) =>
      ({ id: 'r1', draft, preview: fields.preview!(draft), words: 'What this order does.', until: Date.now() + 600_000 }) as Reviewed,
    send: async () => new Promise(() => undefined),
    worth: once(() => live(days.map((d) => ({ t: d.at, v: 60_000 + Number(d.closed) })))),
    change: once(() =>
      live({
        from: '1',
        to: '2',
        deposits: '0',
        withdrawals: '0',
        trading: '1',
        coins: '0',
        funding: '0',
        fees: '0',
        by: ['BTC', 'ETH', 'SOL'].map((asset, i) => ({ asset, where: 'trading', made: String(3 - i), exact: String(3 - i), had: '100' })),
      }),
    ),
    insights: live([]) as never,
    glance: live([]) as never,
    events: live([]),
    whatIf: (at: object) =>
      ({
        equity: '900',
        change: Object.keys(at).some((m) => m.startsWith('ETH')) ? '-110' : '-100',
        openProfit: '1',
        free: '400',
        positions: positions.map((p) => ({ market: p.market, profit: '5' })),
      }) as never,
    leaving: live({ words: 'ETH has no stop loss.', stays: { stops: 1, targets: 1, orders: 4 }, ends: 0, bare: ['ETH-PERP'], fix: null }),
    preview: (d: Draft) =>
      ({
        problems: [],
        before: short,
        after: short,
        size: sizeOf(d) ?? '1',
        value: sizeOf(d) ?? '100',
        margin: '10',
        price: '100',
        worst: '100',
        fee: '0',
        liquidation: { before: null, after: null },
        ...(d.do === 'margin'
          ? {
              ownMargin: {
                asset: 'USDC',
                most: '100',
                keeps: '0',
                safe: true,
                before: { margin: '50', free: '500' },
                after: { margin: '51', free: '499' },
              },
              noLiquidationAfter: true,
            }
          : {}),
      }) as never,
    shared: {
      came: live(null),
      forget: () => undefined,
      link: (of) => linkTo(of.market),
      plain: (of) => `https://trade.example/${of.market}/plain`,
      trade: once(() => live(theirs)),
      draft: () => TAKEN,
      take: async () => TAKEN,
    },
    daily: partial({
      may: live({ lists: 'account', alerts: 'account', messages: 'account', buy: 'account' } as const),
      assets: live(assets),
      asset: once((id) => live(assets.find((a) => a.id === id || a.markets.includes(id))!)),
      find: () => [],
      moved: once(() => live({ up: assets.slice(0, 2), down: assets.slice(2), busy: assets, rose: 2, fell: 2 })),
      board: live({ rows: Object.fromEntries(assets.map((a) => [a.id, figures])), groups: [] }),
      paths: once(() => live({})),
      facts: once((id) =>
        live({
          usual: [],
          best: null,
          worst: null,
          alike: assets
            .filter((a) => a.id !== id.split('-')[0])
            .slice(0, 2)
            .map((asset) => ({ asset, like: '0.9' })),
          against: [],
        }),
      ),
      did: once(() => live(null)),
      away: live(null),
      lists: {
        ...live([
          { id: 'x', name: 'First list', markets: ['BTC-PERP', 'SOL-PERP'] },
          { id: 'y', name: 'Second list', markets: ['ETH-PERP'] },
        ]),
        make: async (n: string) => (calls.push(`make ${n}`), { id: 'z', name: n, markets: [] }),
        change: async (id: string, c: object) => (calls.push(`change ${id} ${JSON.stringify(c)}`), { done: true }),
        drop: async (id: string) => (calls.push(`drop ${id}`), { done: true }),
      } as never,
      alerts: {
        ...live({
          list: ['65000', '2500'].map((price, i) => ({
            id: `a${i}`,
            market: markets[i * 2]!.id,
            price,
            way: i ? 'down' : 'up',
            note: null,
            again: false,
            until: null,
            state: 'watching',
            why: null,
          })),
          watched: 'always',
          room: null,
        }),
        make: async (a: object) => (
          calls.push(`alert ${JSON.stringify(a)}`),
          { id: 'a1', market: 'BTC-PERP', price: '61000', way: 'up', madeAt: NOW, rang: null }
        ),
        change: async (id: string, to: object) => (calls.push(`change ${id} ${JSON.stringify(to)}`), { done: true }),
        pause: async (id: string) => (calls.push(`pause ${id}`), { done: true }),
        remove: async (id: string) => (calls.push(`remove ${id}`), { done: true }),
        look: () => ({ way: 'up', away: '0.1', problem: null }),
        ways: live([]),
      } as never,
      inbox: { ...live({ list: [], unread: 0 }), arrives: () => () => undefined } as never,
      todo: live([]),
      swap: (ask: SwapAsk) => {
        const amount = 'get' in ask ? ask.get : ask.give === 'all' ? '1' : ask.give;
        return {
          problems: [],
          gives: { asset: ask.from, amount },
          gets: { asset: ask.to, amount: '1' },
          worst: '1',
          price: '150',
          cost: '1',
          fee: '1',
          smallest: '1',
          draft: { do: 'swap', from: ask.from, to: ask.to, amount },
        } as never;
      },
    }),
    money: partial<Money>({
      places: live([place('trading', 'Trading', '4150'), place('wallet', 'Your wallet', '60020'), place('spending', 'Spending', '80')]),
      mayLeave: live('400'),
      gaps: live([]),
      ways: live([
        way('outside', 'wallet'),
        way('wallet', 'trading'),
        way('trading', 'wallet'),
        way('wallet', 'somebody'),
        way('wallet', 'spending'),
        way('spending', 'wallet'),
      ]),
      moves: live(moves),
      move: once((id) => live(moves.find((m) => m.id === id) ?? null)),
      people: live([
        { id: 'p1', name: 'Grace', address: '0x' + '1'.repeat(40), lastSent: NOW, times: 1, opens: null },
        { id: 'p2', name: 'Alan', address: '0x' + '2'.repeat(40), lastSent: NOW, times: 1, opens: null },
      ]),
      trades: live(trades),
      hasTraded: live(true),
      untold: live([]),
      statements: live(
        ['December', 'November'].map((name, i) =>
          partial<Statement>({
            ...figure,
            id: `2026-${12 - i}`,
            name: `${name} 2026`,
            from: NOW - (i + 1) * 720 * HOUR,
            to: NOW - i * 720 * HOUR,
            running: !i,
          }),
        ),
      ),
      years: live(['2026', '2025'].map((id, i) => partial<Year>({ ...figure, id, running: !i }))),
      // Nobody gets a file here: what was asked for is all there is to see.
      file: async (of) => {
        opened.push({ k: 'paper', id: 'statement' in of ? of.statement : 'year' in of ? of.year : '' });
        return { refused: 'TEST', words: 'No file here' };
      },
      fees: live({ trading: [], volume: null, next: null, agreed: null }),
      days: once(() => live([])),
      results: once(() =>
        live(
          partial({
            total: '1',
            rows: [],
            left: [],
            won: 1,
            lost: 1,
            closed: '1',
            openNow: '1',
            openBefore: '0',
            coins: '0',
            funding: '0',
            fees: '0',
            since: NOW - 7 * 24 * HOUR,
          }),
        ),
      ),
      activity: (ask) => activityOf(ask),
      reply: async (id, x) => (calls.push(`reply ${id} ${JSON.stringify(x)}`), { ok: true }),
      review: async (draft) =>
        ({
          id: 'r2',
          draft,
          preview: fields.money!.preview(draft),
          words: 'Where it goes.',
          steps: [],
          must: [{ must: 'accept', id: 'first', words: 'I know this address' }],
          until: Date.now() + 600_000,
        }) as never,
      preview: () => ({ problems: [], way: null, amount: '1', fee: '0', arrives: '1', takes: 1, from: null, to: null, risk: null }),
    }),
  };
  return partial<Plug>(fields);
}

let box: HTMLElement, root: Root;
const broke: string[] = [];
/** One for the whole test: it sees whatever becomes something else on the page. */
let watcher: MutationObserver,
  moved = false,
  /** Goes up with every change on the page: what was looked up before it is looked up again. */
  looks = 0;
const look = (): number => {
  if (watcher.takeRecords().length) {
    moved = true;
    looks++;
  }
  return looks;
};
/** The same look at the same page is only taken once. */
const seenAt = <K, V>(all: { get(k: K): [number, V] | undefined; set(k: K, v: [number, V]): unknown }, read: (k: K) => V) => {
  return (k: K): V => {
    const at = look(),
      had = all.get(k);
    if (had?.[0] === at) return had[1];
    const v = read(k);
    all.set(k, [at, v]);
    return v;
  };
};
/** The test browser's own lists: asked through its public ones, each look at the page costs ten times as much, and there are fifty thousand. */
const inside = (name: string): symbol => Object.getOwnPropertySymbols(document.body).find((x) => x.description === name)!,
  [KIDS, NODES, DATA] = [
    inside('elementArray'),
    inside('nodeArray'),
    Object.getOwnPropertySymbols(document.createTextNode('')).find((x) => x.description === 'data')!,
  ];
type Raw = Element & Record<symbol, unknown>;
/** Every element of the page by its tag, in the order of the page, and all of them under “*”. */
const tagged = seenAt(new WeakMap<Element, [number, Map<string, HTMLElement[]>]>(), (where: Element): Map<string, HTMLElement[]> => {
  const all: HTMLElement[] = [],
    by = new Map([['*', all]]),
    walk = (el: Element): void => {
      for (const x of (el as Raw)[KIDS!] as HTMLElement[]) {
        all.push(x);
        const tag = x.localName,
          same = by.get(tag);
        if (same) same.push(x);
        else by.set(tag, [x]);
        walk(x);
      }
    };
  walk(where);
  return by;
});
/** The offer line isn’t switched on. Said outright, because the app else looks for it in the whole page at every draw. */
const forget = (): void => {
  Object.assign(window, { innerWidth: 1024, innerHeight: 768 });
  localStorage.clear();
  sessionStorage.clear();
  askAgain();
  localStorage.setItem('intafaced:switch:one-line', '0');
};
/** The browser's own small windows, which happy-dom doesn't have: a press on their button, `hidePopover` and Escape close them, and each time the browser says so. */
const from = new WeakMap<Element, HTMLElement>();
const popover = (el: HTMLElement, open: boolean): void => {
  if (el.hasAttribute('data-open-popover') === open) return;
  if (open) from.set(el, document.activeElement as HTMLElement);
  el.toggleAttribute('data-open-popover', open);
  if (!open && el.contains(document.activeElement)) from.get(el)?.focus();
  el.dispatchEvent(Object.assign(new Event('toggle'), { newState: open ? 'open' : 'closed', oldState: open ? 'closed' : 'open' }));
};
/** The page's own clock never goes back, also from one test to the next. */
let clock = 0;
/** The browser's own way back: it answers a moment later, as in a browser. */
function wayBack(): { steps: { state: unknown; url: string }[]; at: number } {
  const way = { steps: [{ state: null as unknown, url: '/' }], at: 0 };
  vi.spyOn(history, 'state', 'get').mockImplementation(() => way.steps[way.at]!.state);
  vi.spyOn(history, 'pushState').mockImplementation((state, _, url) => {
    way.steps = [...way.steps.slice(0, way.at + 1), { state: structuredClone(state), url: String(url ?? way.steps[way.at]!.url) }];
    way.at++;
  });
  vi.spyOn(history, 'replaceState').mockImplementation((state, _, url) => {
    way.steps[way.at] = { state: structuredClone(state), url: String(url ?? way.steps[way.at]!.url) };
  });
  const go = (by = 0): void =>
    void setTimeout(() => {
      way.at = Math.max(0, Math.min(way.steps.length - 1, way.at + by));
      dispatchEvent(new PopStateEvent('popstate', { state: way.steps[way.at]!.state }));
    }, 0);
  vi.spyOn(history, 'go').mockImplementation(go);
  vi.spyOn(history, 'back').mockImplementation(() => go(-1));
  return way;
}
beforeEach(() => {
  const size = { width: 1600, height: 900, top: 0, left: 0, right: 1600, bottom: 900, x: 0, y: 0 };
  Object.assign(HTMLElement.prototype, {
    showPopover(this: HTMLElement) {
      popover(this, true);
    },
    hidePopover(this: HTMLElement) {
      popover(this, false);
    },
    togglePopover(this: HTMLElement) {
      popover(this, !this.hasAttribute('data-open-popover'));
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
    scrollIntoView() {},
  });
  HTMLElement.prototype.animate = () => {
    const run = {
      finished: Promise.resolve(),
      onfinish: null as null | (() => void),
      cancel() {},
      finish() {},
      play() {},
      pause() {},
      addEventListener() {},
      removeEventListener() {},
    };
    setTimeout(() => run.onfinish?.(), 0);
    return run as never;
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      say;
      constructor(say: (e: unknown[]) => void) {
        this.say = say;
      }
      observe(target: Element) {
        this.say([
          {
            target,
            contentRect: size,
            borderBoxSize: [{ inlineSize: 1600, blockSize: 900 }],
            contentBoxSize: [{ inlineSize: 1600, blockSize: 900 }],
          },
        ]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  // Plain ones and no spies: a spy keeps every call, and these are asked a million times.
  for (const k of ['clientWidth', 'offsetWidth']) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => 1600 });
  for (const k of ['clientHeight', 'offsetHeight']) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => 900 });
  Element.prototype.getBoundingClientRect = () => ({ ...size, toJSON: () => size });
  Element.prototype.getClientRects = () => [size] as never;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      say;
      constructor(say: (e: unknown[]) => void) {
        this.say = say;
      }
      observe(target: Element) {
        this.say([{ target, isIntersecting: true, intersectionRatio: 1, boundingClientRect: {}, time: 0 }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const sheet = document.createElement('canvas'),
    pen: unknown = new Proxy(() => undefined, {
      get: (_, k) => (k === 'width' ? 1 : k === 'canvas' ? sheet : pen),
      apply: () => pen,
      set: () => true,
    });
  vi.stubGlobal(
    'Path2D',
    class {
      constructor() {
        return pen as never;
      }
    },
  );
  HTMLCanvasElement.prototype.getContext = ((kind: string) => (kind === '2d' ? pen : null)) as never;
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: async () => [], ready: Promise.resolve(), check: () => true, addEventListener() {}, removeEventListener() {} },
  });
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  // A figure that rolls to its new value is there at the next picture: nobody looks at what lies between.
  // No sheet of styles is read here, so what stands on the element is all there is.
  vi.stubGlobal('getComputedStyle', (x: HTMLElement) => x.style);
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 390));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  clock += 1_000_000;
  const from0 = clock - NOW;
  performance.now = () => Date.now() + from0;
  forget();
  watcher = new MutationObserver(() => {
    moved = true;
    looks++;
  });
  watcher.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  box = document.body.appendChild(document.createElement('div'));
  // A part that breaks leaves an empty place, and nothing in an empty place can be wrong.
  const breaks = (e: unknown): void => void broke.push(String((e as Error)?.stack ?? e).slice(0, 400));
  root = createRoot(box, { onCaughtError: breaks, onUncaughtError: breaks });
});
afterEach(() => {
  const broken = broke.splice(0);
  watcher.disconnect();
  act(() => root.unmount());
  // The charts share one clock: a picture that never came would keep it waiting in every test after this one.
  vi.advanceTimersByTime(400);
  for (const t of timesOf.values()) t.close();
  timesOf.clear();
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  first = null;
  late = [];
  boxesFull = false;
  expect(broken).toEqual([]);
});

const col = { lane: 'stage', at: 0, pick: null, span: 1 as const, rows: 40, next: null, from: null };
const opened: unknown[] = [];
/** The line of one account runs for as long as its product stands. */
const timesOf = new Map<Plug, Times>();
function mac(page: JSX.Element, plug: Plug): JSX.Element {
  let times = timesOf.get(plug)!;
  if (!times) {
    timesOf.set(plug, (times = new Times(plug, false)));
    times.open();
  }
  const house = partial<House>({
    plug,
    times,
    open: (_l, _a, _i, p) => void opened.push(p),
    desk: (market) => void opened.push({ room: 'desk', market }),
    leave: (v) => void opened.push(v),
    home: () => void opened.push({ room: 'home' }),
    finds: { use: () => ({}) as never, pick: () => {}, say: (words) => void opened.push({ find: words }) },
  });
  return (
    <HouseIs.Provider value={house}>
      <Opens.Provider value={(p) => void opened.push(p)}>
        <ColIs.Provider value={col}>{page}</ColIs.Provider>
      </Opens.Provider>
    </HouseIs.Provider>
  );
}
const shell = {
  page: 'desk',
  market: 'ETH-PERP',
  limit: null,
  accepted: null,
  instruction: null,
  asking: null,
  connected: true,
  tell: (words: string) => void (words && calls.push(`says ${words}`)),
  go: (room: string, market?: string, part?: string) => void opened.push({ room, market, part }),
  popup: (popup: unknown, text?: string) => void opened.push({ popup, text }),
  review: (draft: unknown) => void opened.push({ k: 'sure', draft }),
  workspace: 'Trading',
  layout: () => undefined,
  settings: { volume: true, rail: true, levels: true },
  setSettings: () => undefined,
  at: (price: string, market: string) => void opened.push({ price, market }),
  prepare: (intent: unknown) => void opened.push({ intent }),
};
const desk = (page: JSX.Element, plug: Plug) => (
  <Engine.Provider value={plug}>
    <Shell.Provider value={shell as never}>
      <Bench>
        <TicketLink>
          <HandsContext.Provider value={hands}>
            <MovingStop>{page}</MovingStop>
          </HandsContext.Provider>
        </TicketLink>
      </Bench>
    </Shell.Provider>
  </Engine.Provider>
);
const way0 = { back: (n: number) => void opened.push({ back: n }), shut: () => void opened.push('shut') };
const G = '0x' + '1'.repeat(40);
const LISTS: Page[] = [
  { k: 'worth' },
  { k: 'taxes' },
  { k: 'months' },
  { k: 'trades' },
  { k: 'place', where: 'trading' },
  { k: 'place', where: 'wallet' },
  { k: 'next' },
  { k: 'away' },
  { k: 'activity' },
  { k: 'people' },
  { k: 'order', id: 'o2' },
  { k: 'move', id: 'm2' },
  { k: 'move', id: 'm1' },
  { k: 'line', id: 'l2' },
  { k: 'line', id: 'l3' },
  { k: 'move', id: 'm3' },
  { k: 'move', id: 'm4' },
  { k: 'move', id: 'm5' },
];
const FORMS: Page[] = [
  { k: 'markets', buy: true },
  { k: 'coin', id: 'BTC' },
  { k: 'coin', id: 'ETH' },
  { k: 'coin', id: 'SOL' },
  { k: 'coin', id: 'DOGE' },
  { k: 'deal', market: 'BTC-PERP', id: 'c2' },
  { k: 'alert', id: 'BTC', market: 'BTC-PERP' },
  { k: 'swap', id: 'SOL', way: 'buy' },
  { k: 'swap', id: 'SOL', way: 'sell' },
  { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' },
  { k: 'exit', id: 'BTC', market: 'BTC-PERP', what: 'stop' },
  { k: 'exit', id: 'ETH', market: 'ETH-PERP', what: 'target' },
  { k: 'add' },
  { k: 'shift', from: 'trading', to: 'wallet' },
  { k: 'send', to: G, name: 'Grace' },
];
const HALF: Draft = { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' };
const CLOSE: Draft = { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' };
/** What comes after a press on a form: the look at it, and what became of it. */
const AFTER: Page[] = [
  { k: 'sure', draft: CLOSE },
  { k: 'sure', draft: { do: 'swap', from: 'USDC', to: 'SOL', amount: '50' } as never },
  {
    k: 'done',
    draft: CLOSE,
    words: 'Closed',
    since: NOW - 1000,
    heard: NOW,
    out: { result: 'accepted', filled: '2', price: '60000', orders: [], protected: true, left: null },
  },
  { k: 'sold', asset: 'SOL', amount: '1', price: '150', gets: '150', fee: '1', left: '0', dollars: '1150', at: NOW },
  { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '50', from: 'trading', to: 'wallet' } },
  { k: 'told', words: 'It is done', good: true },
  { k: 'margin', id: 'BTC', market: 'BTC-PERP', way: 'add' },
];
const MARGIN: Page = { k: 'margin', id: 'ETH', market: 'ETH-PERP', way: 'add' };
type Draw = (p: Plug) => JSX.Element;
/** `before`: the same screen about something else. Whoever goes from one to the other sees nothing of the first. */
type Screen = [name: string, about: string | null, draw: Draw, before?: Draw];
const ELSE: Record<string, string> = {
  BTC: 'ETH',
  ETH: 'BTC',
  SOL: 'BTC',
  DOGE: 'BTC',
  'BTC-PERP': 'ETH-PERP',
  'ETH-PERP': 'BTC-PERP',
  o2: 'o3',
  m2: 'm1',
  m1: 'm2',
  l2: 'l1',
  l3: 'l7',
  m3: 'm4',
  m4: 'm3',
  m5: 'm4',
  c2: 'c1',
  trading: 'wallet',
  wallet: 'trading',
};
const other = <P extends Any>(p: P): P => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, ELSE[v as string] ?? v])) as P;
const coinOf = (p: object): string | null => {
  const v = p as { id?: string; market?: string; k?: string };
  return v.market?.split('-')[0] ?? (COINS.some(([c]) => c === v.id) ? v.id! : v.k === 'order' ? 'BTC' : null);
};
const address = (v: object): string => '/' + Object.values(v).filter(Boolean).join('/');
const say = (p: object): string =>
  Object.values(p)
    .filter((v) => v !== G)
    .join(' ');
const sheet = (p: Any): JSX.Element => (
  <SheetIs
    key={say(p)}
    sheet={{ id: 1, page: p, out: false, line: null }}
    at={0}
    z={1}
    next={null}
    from={null}
    top
    close={() => void opened.push('shut')}
    stay={() => true}
    gone={() => undefined}
    under={() => null}
  />
);
const desktop = (p: Plug): JSX.Element => (
  <Desktop
    plug={p}
    version={1 as never}
    at={{ room: 'desk', market: 'ETH-PERP' }}
    leave={(v) => void opened.push(v)}
    here={(v) => void opened.push(v)}
  />
);
const visitors = new WeakMap<Plug, Plug>();
/** Somebody who hasn't signed in: nothing of theirs can be read. */
const visitor = (p: Plug): Plug => {
  let v = visitors.get(p);
  const none = cell<never>({ is: 'unknown', why: 'Sign in to see it.' } as never);
  if (!v)
    visitors.set(
      p,
      (v = {
        ...p,
        who: cell(known({ as: 'visitor', name: null, blocked: 'Sign in to trade.' })),
        account: none,
        positions: none,
        orders: none,
        holdings: none,
        fills: none,
        trades: none,
      } as Plug),
    );
  return v;
};
const quiets = new WeakMap<Plug, Plug>();
/** Somebody whose money came in long ago: nothing moves. */
const quiet = (p: Plug): Plug => {
  const arrived = ['l3', 'l7'].map((id) => {
    const l = lines.find((x) => x.id === id)!;
    return { id, at: l.at, what: 'deposit' as const, words: l.words, market: null, amount: '1', state: 'done' as const };
  });
  if (!quiets.has(p)) quiets.set(p, { ...p, events: live(arrived), money: { ...p.money!, moves: live([]) } });
  return quiets.get(p)!;
};
/** The same account with something else in it, one for each plug. */
const but = (more: (p: Plug) => Partial<Plug>) => {
  const all = new WeakMap<Plug, Plug>();
  return (p: Plug): Plug => {
    if (!all.has(p)) all.set(p, { ...p, ...more(p) });
    return all.get(p)!;
  };
};
/** Somebody with money and nothing open yet. */
const newcomer = but(() => ({ positions: live([]), orders: live([]) }));
/** Somebody who follows nothing. */
const listless = but((p) => ({
  watchlist: { ...live([]), set: () => undefined },
  daily: { ...p.daily!, lists: { ...p.daily!.lists, ...live([{ id: 'x', name: 'First list', markets: [] }]) } as never },
}));
/** Somebody whose trade is close to its end. */
const inDanger = but(() => ({
  positions: live([position('ETH', 'short', { liquidation: '3030', noLiquidation: false, room: '0.01' })]),
}));
/** Somebody whose trade has its own margin. */
const alone = but(() => ({ positions: live([position('ETH', 'short', { marginMode: 'isolated' })]) }));
/** Coins in the wallet can be sold where they lie. */
const seller = but((p) => {
  const look = ({ asset, amount }: { asset: string; amount: Dec | 'all' }) => {
    const n = amount === 'all' ? '1' : amount;
    return {
      asset,
      have: '1000',
      amount: n,
      price: priceOf(asset),
      value: n,
      fee: '0',
      gets: n,
      left: '1',
      dollars: { before: '70', after: '71' },
      problem: null,
    };
  };
  return {
    money: {
      ...p.money!,
      sale: {
        look,
        review: async (ask) => ({ id: 'r3', ask, sale: look(ask), words: 'What this sale does.', until: Date.now() + 600_000 }),
        send: async () => new Promise(() => undefined),
      },
    },
  };
});
/** Who opened the link to somebody else's trade. */
const invited = but((p) => ({ shared: { ...p.shared!, came: live('https://trade.example/theirs') } }));
const ended = live({
  ...theirs,
  market: 'DOGE-PERP',
  closedAt: NOW - 600_000,
  exit: '3100',
  taking: { is: 'no' as const, words: 'It is over.' },
});
/** The one they sent is over, so nobody can take it any more. */
const over = but((p) => ({
  shared: {
    ...p.shared!,
    came: live('https://trade.example/theirs'),
    trade: () => ended,
  },
}));
/** The same account where more coins can be bought than the ones it has. */
const offered = but((p) => {
  const all = [...assets, ...MORE.map(assetOf)];
  return {
    markets: live(allMarkets),
    daily: {
      ...p.daily!,
      assets: live(all),
      asset: once((id) => live(all.find((a) => a.id === id || a.markets.includes(id))!)),
      board: live({ rows: Object.fromEntries(all.map((a) => [a.id, figures])), groups: [] }),
    },
  };
});
/** Two orders that wait for the market. */
const waiting = but(() => {
  const all = (['ETH', 'SOL'] as const).map((coin, i) => ({
    id: `w${i}`,
    line: `if ${coin} is 10`,
    market: `${coin}-PERP`,
    when: { is: 'touch' as const, way: 'down' as const, price: '10' },
    draft: null,
    words: `${coin} reaches 10`,
    act: 'tell me',
    mode: 'ask' as const,
    at: NOW - HOUR,
    until: NOW + 24 * HOUR,
    state: 'waiting' as const,
    happened: null,
    why: null,
    closes: null,
    does: null,
  }));
  return {
    waits: {
      ...live(all),
      look: () => null,
      make: async () => ({ id: 'w9' }),
      change: async (id: string) => ({ id }),
      drop: async (id: string) => (calls.push(`drop ${id}`), { id }),
    },
  } as never;
});
/** Who has done nothing yet. */
const idle = but((p) => ({
  seen: { ...p.seen!, activity: live<Drawn>({ days: [], weeks: [], trades: [], untold: [], lines: [], more: false, gaps: [] }) },
  events: live([]),
}));
/** Who began two days ago: too few days for a line, so each trade has a block of its own. */
const starter = but((p) => ({
  seen: {
    ...p.seen!,
    activity: live<Drawn>({ days: days.slice(-3), weeks: weeks.slice(-1), trades, untold: [], lines, more: false, gaps: [] }),
  },
}));
/** Who comes back after two days. */
const returned = but((p) => ({
  daily: {
    ...p.daily!,
    away: live({ since: NOW - 48 * HOUR, moved: assets.slice(0, 3).map((asset) => ({ asset, from: '100', change: '0.1' })), told: [] }),
  },
  events: live(lines.slice(0, 3).map((l) => ({ ...l, state: 'done' as const }))) as never,
}));
/** Somebody with a lot of everything: more than one page of it shows at first. */
const rich = but((p) => {
  const ids = MORE.map(([id]) => id),
    coins = [...holdings, ...ids.map((id) => holding(id, 'wallet', '40'))],
    past = Array.from({ length: 45 }, (_, i) => trade(`d${i}`, ids[i % ids.length]!, 70 + i * 3, String(30 + i))),
    all = [...assets, ...MORE.map(assetOf)],
    told = past.map((t, i) => line(`n${i}`, t.market.split('-')[0]!, `${t.market.split('-')[0]} long closed`, 70 + i * 3, { trade: t.id }));
  return {
    markets: live(allMarkets),
    positions: live([...positions, ...ids.map((id) => position(id, 'long', { day: '1' }))]),
    holdings: live(coins),
    trades: live([...trades, ...past]),
    daily: {
      ...p.daily!,
      assets: live(all),
      asset: once((id) => live(all.find((a) => a.id === id || a.markets.includes(id))!)),
    },
    seen: {
      ...p.seen!,
      holdings: live(coins),
      activity: live<Drawn>({ days, weeks, trades: [...trades, ...past], untold: [], lines: [...lines, ...told], more: false, gaps: [] }),
    },
    money: {
      ...p.money!,
      places: live([
        { ...place('trading', 'Trading', '4150'), mayLeave: '400', stuck: [{ what: 'margin', amount: '100', words: 'Holds your trades' }] },
        place('wallet', 'Your wallet', '60020'),
        place('spending', 'Spending', '80'),
      ] as never),
    },
  };
});
/** Two trades closed with one press, a moment ago. */
const closed = but(() => ({ trades: live([trade('c8', 'BTC', 0, '25'), trade('c9', 'ETH', 0, '26'), ...trades]) }));

/** What the money that has to stay out of trading comes to here: some of it still is in trading. */
const SAFE_MOVE = { do: 'move', asset: 'USDC', amount: '130', from: 'trading', to: 'wallet' } as const;
/** Somebody with everything that can ask for something: trades in danger with a press that helps, places nobody could read, and money that isn't safe yet. */
const worried = but((p) => {
  const target = cell(known<Dec | null>('200'));
  return {
    positions: live([
      position('ETH', 'short', { liquidation: '3030', noLiquidation: false, room: '0.01' }),
      position('BTC', 'long'),
      position('SOL', 'long'),
    ]),
    dangers: live([
      {
        kind: 'near liquidation',
        market: 'ETH-PERP',
        words: 'ETH is 1% from its end',
        cost: null,
        title: 'ETH is near its end',
        fix: { ...HALF, market: 'ETH-PERP' },
      },
      {
        kind: 'no stop',
        market: 'SOL-PERP',
        words: 'SOL has no stop',
        cost: null,
        title: 'SOL has no stop',
        fix: { do: 'protect', market: 'SOL-PERP', stop: '140', target: 'keep' },
      },
      { kind: 'funding', market: 'BTC-PERP', words: 'BTC costs a lot to hold', cost: null, title: 'BTC costs a lot', fix: null },
    ] as never),
    leaving: live({
      words: 'SOL has no stop.',
      stays: { stops: 1, targets: 1, orders: 4 },
      ends: 0,
      bare: ['SOL-PERP'],
      fix: null,
      walk: {
        is: 'not yet' as const,
        words: 'Not yet',
        line: 'BTC can go too far.',
        fix: { do: 'protect', market: 'BTC-PERP', stop: '56000', target: 'keep' } as Draft,
      },
    }),
    safeMoney: {
      setting: live({ target: '200', updatedAt: NOW, winHandledAt: null }),
      status: live({
        configured: true,
        explicitTarget: '200',
        billsTotal: '930',
        target: '200',
        suggestedFromBills: null,
        extraCushion: '0',
        outsideSafe: '70',
        inTransitToSafe: '0',
        shortfall: '130',
        covered: false,
        singleBalanceExchange: false,
        maxSafeWithdraw: '130',
        moveOffer: { amount: '130', fee: '0', arrives: '130', draft: SAFE_MOVE, coversAll: true },
        unknownReason: null,
      }),
      line: live(null),
      setTarget: (amount) => (calls.push(`safe ${amount ?? 'off'}`), target.set(known(amount)), true),
      checkMove: () => ({
        is: 'clear',
        dipAmount: null,
        outsideBefore: null,
        outsideAfter: null,
        afterLoss: false,
        holdMs: 650,
        line: null,
        why: null,
      }),
      dismiss: () => undefined,
      markWinHandled: () => undefined,
    },
    reading: live({
      first: FINDINGS[0]!,
      all: FINDINGS,
      best: FINDINGS.slice(0, 3),
      past: { state: 'read', fills: 9, trades: 9, since: NOW, words: '9 fills' },
    }),
    money: {
      ...p.money!,
      gaps: live([
        { id: 'spending', words: 'Spending couldn’t be read' },
        { id: 'wallet-base', words: 'Your wallet on Base couldn’t be read' },
      ] as never),
    },
  };
});
const finding = (id: Finding['id'], words: string, opens: Finding['opens'], press: string): Finding => ({
  id,
  words,
  how: 'Counted from your trades.',
  figures: [{ name: 'Fees', amount: '1', in: 'USDC' }],
  urgent: false,
  market: 'market' in opens ? opens.market : null,
  side: 'long',
  ask: null,
  opens,
  press,
  trades: [],
  sure: 'counted',
  at: null,
  period: null,
});
const FINDINGS: readonly Finding[] = [
  finding('no stop', 'Your SOL long has no stop.', { to: 'stop', market: 'SOL-PERP' }, 'Set a stop for SOL'),
  finding('last trade', 'Your last BTC trade lost.', { to: 'trade', id: 'c2' }, 'Show the BTC trade'),
  finding('near liquidation', 'ETH is close to its end.', { to: 'walk', market: 'ETH-PERP' }, 'Open ETH'),
  finding('if it moves', 'DOGE moves a lot.', { to: 'what if', asset: 'DOGE', market: 'DOGE-PERP', move: '-0.1' }, 'Open DOGE'),
];
/** The switch of the one line, for a screen that has it on. */
const switched = (p: Plug): Plug => {
  localStorage.setItem('intafaced:switch:one-line', '1');
  return p;
};
/** Where somebody else's account is looked at: `p.look` says which one, and null is the way back. */
const looks0 = (p: Plug): Partial<Plug> => ({
  look: async (address) => (calls.push(`look ${address ?? 'back'}`), {}) as never,
  toWatch: live([
    { name: 'A large account', address: '0x' + 'a'.repeat(40) },
    { name: 'A quiet account', address: '0x' + 'b'.repeat(40) },
  ]),
  examples: [],
  glance: live(
    (['SOL', 'BTC'] as const).map((c) => ({
      id: 'stops',
      state: 'known',
      words: `${c} has no stop`,
      market: `${c}-PERP`,
      figures: [],
    })) as never,
  ),
  kept: p.kept,
});
/** What somebody sets there stands there. */
const settable = <T,>(value: T) => {
  const c = cell(known(value));
  return { ...c, set: (next: T) => c.set(known(next)) };
};
const onlooker = but((p) => ({ ...looks0(p), mode: 'watching', looking: live({ state: 'open' as const, address: G, words: null }) }));
const borrower = but((p) => ({
  ...looks0(p),
  mode: 'watching',
  looking: live({ state: 'open' as const, address: G, words: null }),
  borrowed: { address: G, at: NOW, asked: settable({ market: null, move: -10, all: false }) },
}));
/** A waiting order that only tells, one that acts, and two that have happened. */
const readied = but((p) => {
  const one = (id: string, coin: string, state: 'waiting' | 'ready') => ({
    id,
    line: `if ${coin} is 10, close half`,
    market: `${coin}-PERP`,
    when: { is: 'touch' as const, way: 'down' as const, price: '10' },
    draft: { ...HALF, market: `${coin}-PERP` } as Draft,
    words: `${coin} reaches 10`,
    act: `close half of ${coin}`,
    mode: 'ask' as const,
    at: NOW - HOUR,
    until: NOW + 24 * HOUR,
    state,
    happened: state === 'ready' ? { at: NOW - 60_000, price: '10', words: `${coin} reached 10`, late: false } : null,
    why: null,
    closes: null,
    does: null,
  });
  return {
    waits: {
      ...live([one('w5', 'SOL', 'ready'), one('w6', 'DOGE', 'ready'), one('w7', 'ETH', 'waiting')]),
      look: () => null,
      make: async () => ({ id: 'w9' }),
      change: async (id: string) => ({ id }),
      drop: async (id: string) => (calls.push(`drop ${id}`), { id }),
    },
    kept: p.kept,
  } as never;
});
/** What the app keeps for this account, with these in it from the start. */
const keeps = (all: Record<string, unknown>): Partial<Plug> => {
  const cells = new Map<string, ReturnType<typeof cell<unknown>>>();
  return {
    kept: ((name: string, first: unknown) => {
      if (!cells.has(name))
        cells.set(name, cell(known(Object.entries(all).find(([k]) => name === k || name.startsWith(`${k}:`))?.[1] ?? first)));
      const c = cells.get(name)!;
      return { ...c, set: (next: unknown) => c.set(known(next)) };
    }) as never,
  };
};
const receipt = (draft: Draft) => ({
  at: NOW - HOUR,
  out: { result: 'accepted', filled: '2', price: '60000', orders: [], protected: true, left: null },
  sealed: { id: 'r1', draft, preview: { effect: 'closes' }, words: '', until: NOW },
});
/** Who closed a trade before this page was opened. */
const receipted = but(() => keeps({ 'desk:receipt': receipt(CLOSE) }));
/** Whose stop was asked for and isn't there. */
const bared = but(() => ({ ...keeps({ 'desk:bare': { market: 'ETH-PERP', stop: '3100' } }) }));
/** Who was away for a night: trades ended meanwhile. */
const absent = but((p) => ({
  ...keeps({ 'desk:here': NOW - 12 * HOUR }),
  since: once(() => live('55')) as never,
  daily: { ...p.daily! },
}));
/** One sentence with one button, whatever the button leads to. */
const told = (press: LinePress, words: string, button: string, moment: Moment = 'leave', more: Partial<OneLine> = {}): OneLine => ({
  id: 'one',
  moment,
  words,
  button,
  press,
  stake: '1',
  until: null,
  ...more,
});
/** The sentence that stands there now. */
const spoken = cell<OneLine | null>(known(null));
const NO_RULES = {
  dayLoss: null,
  pause: null,
  count: null,
  done: null,
  today: { lost: '0', trades: null, until: NOW + 12 * HOUR },
  met: null,
} as never;
const teller = but((p) => ({
  rest: partial({
    rules: live(NO_RULES),
    do: async (x: unknown) => (calls.push(`rest ${JSON.stringify(x)}`), { result: 'done' }) as never,
  }) as never,
  lines: {
    on: true,
    now: spoken,
    withDraft: () => (spoken.read() as { value: OneLine | null }).value,
    ignore: (l) => void calls.push(`later ${l.id}`),
    dismiss: (l) => void calls.push(`away ${l.id}`),
  },
  person: partial({
    can: () => true,
    standing: live({ is: 'open' } as never),
    telling: live({ ways: [{ way: 'push', state: 'not set up', to: null, words: '' }], about: [] } as never),
  }) as never,
  safeMoney: worried(p).safeMoney!,
}));
/** Whose size got smaller after money left trading. */
const smaller = but((p) => ({
  usualSize: {
    ...cell({ is: 'known', value: { asset: 'USDC', since: NOW - 3 * HOUR, usual: '1000', larger: 0 }, at: NOW } as Known<never>),
    set: () => undefined,
  },
  records: live([]) as never,
  money: {
    ...p.money!,
    crossed: live([{ ...move('m9', 'Out', '1000', 'arrived'), arrives: '1000', startedAt: NOW - HOUR, endedAt: NOW - HOUR }]),
  },
}));
/** An hour that was recorded, with one trade in it. */
const HOUR_WAS: ReplayScenarioPublic = {
  id: FIRST,
  title: '2.5 BTC long',
  subtitle: '',
  source: 'recorded',
  address: null,
  startMs: NOW - 5 * HOUR,
  endMs: NOW - 5 * HOUR + 600_000,
  primaryMarket: 'BTC-PERP',
  markets: [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      tickSize: '0.1',
      lotSize: '0.001',
      markPrice: '49199',
      bid: '49199',
      ask: '49200',
    },
  ],
  leadCandles: [
    {
      symbol: 'BTC-PERP',
      candles: Array.from({ length: 30 }, (_, i) => ({
        openMs: NOW - 5 * HOUR - (30 - i) * 60_000,
        openPrice: '49250',
        highPrice: String(49260 + i),
        lowPrice: String(49190 - i),
        closePrice: '49199',
        baseVolume: '12',
      })),
    },
  ],
  startEquity: '4297.5',
  startCash: '4750',
  free: '1800',
  marginUsed: '2950',
  openProfit: '-452.5',
  makerFeeBps: '1.5',
  takerFeeBps: '4.5',
  positions: [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '2.5',
      entryPrice: '49380',
      markPrice: '49199',
      margin: '2950',
      leverage: 40,
      marginMode: 'isolated',
      unrealisedPnl: '-452.5',
      liquidationPrice: '48210.2',
    },
  ],
  orders: [],
  gaps: [],
};
const DECIDED = (d: ReplayDecision): string => (!d ? 'nothing' : d.kind === 'protect' ? `stop ${d.stopPrice}` : d.kind);
const recorder = (hour: ReplayScenarioPublic | null) =>
  but(() => ({
    replay: partial({
      scenarios: async () => (
        calls.push('asked'),
        hour ? { ok: true as const, value: [hour as never] } : { ok: false as const, words: 'Nothing came.' }
      ),
      scenario: async () => ({ ok: true as const, value: hour! }),
      run: async ({ decisionB }: { decisionB: ReplayDecision }) => (
        calls.push(`ran ${DECIDED(decisionB)}`),
        { ok: false as const, words: 'TEST' }
      ),
    }) as never,
  }));
const recorded = recorder(HOUR_WAS),
  unrecorded = recorder(null);
/** The ten minutes on the phone: each step of theirs is one page. */
function Ten({ plug }: { plug: Plug }): JSX.Element {
  const [part, turn] = useState<TenPart>('');
  return <TenRoom plug={plug} id={null} part={part} turn={turn} back={() => opened.push({ room: 'home' })} />;
}
/** The desk of that hour: what stands above it, under its trade and beside its prices. */
function ThenDesk(): JSX.Element {
  const [stop, askStop] = useState<Dec | null>(null),
    now = useMemo<RecordedDesk>(
      () => ({
        scenario: HOUR_WAS,
        decide: async (d) => (calls.push(`ran ${DECIDED(d)}`), { ok: true }),
        running: false,
        stop,
        askStop,
        back: () => void opened.push({ room: 'now' }),
        Bar: RecordedBar,
        Decide,
        Rungs,
      }),
      [stop],
    );
  return (
    <RecordedContext.Provider value={now}>
      <RecordedBar now={now} />
      <Decide />
      <Rungs m={markets[0]!} />
    </RecordedContext.Provider>
  );
}
const recalled = but(() => ({
  positions: live([position('BTC', 'long', { liquidation: '50000', noLiquidation: false, size: '2.5' })]),
}));
/** Who may give a name to somebody they send to. */
const namer = but((p) => ({
  money: { ...p.money!, name: async (_: string, name: string) => (calls.push(`name ${name}`), { ok: true as const }) },
}));
/** Days with prices of their own, for what is made of them. */
const priced = but(() => ({
  candles: once(() => ({
    ...live(Array.from({ length: 60 }, (_, i) => ({ t: NOW - (60 - i) * 24 * HOUR, o: 3000, h: 3100 + i, l: 2900 - i, c: 3000, v: 5 }))),
    older: async () => false,
  })) as never,
}));
/** More markets than fit on a page. */
const crowd = but((p) => {
  const all = Array.from({ length: 50 }, (_, i) => marketOf([`Q${i}`, `Quant ${i}`, '40'])).flat();
  return {
    markets: live([...markets, ...all]),
    quotes: live({ ...quotes, ...Object.fromEntries(all.map((m) => [m.id, quotes['ARB-PERP']!])) }),
    quote: once((m) => live(quotes[m] ?? quotes['ARB-PERP']!)),
    positions: live(
      all
        .filter((m) => m.kind === 'perp')
        .slice(0, 45)
        .map((m) => position(m.base, 'long')),
    ),
    daily: p.daily!,
  };
});
/** Who can look at an account of their own by its address. */
const copier = but(() => ({
  copy: partial({
    now: live({ at: 'none' as const }),
    read: async (x: object) => (calls.push(`read ${JSON.stringify(x)}`), null),
  }) as never,
}));
/** The same once an address was asked for and nothing came: the field stands there, and the market of today beside it. */
const importing = but(() => ({
  copy: partial({
    now: live({
      at: 'failed' as const,
      why: 'no answer' as const,
      words: 'Hyperliquid did not answer. Try again.',
      others: [],
      made: null,
    }),
    read: async (x: object) => (calls.push(`read ${JSON.stringify(x)}`), null),
    clear: async () => void calls.push('clear copy'),
  }) as never,
}));
/** Who isn't signed in and is offered the recorded trade, or has done it already. */
const guest = (p: Plug, done = false): Plug => {
  sessionStorage.setItem('intafaced:switch:ten-minutes-offer', '1');
  askAgain();
  if (done) doneRecorded();
  return copier(visitor(recorded(p)));
};
/** An order that would hurt something else, and how small it has to be so that it doesn't. */
const harmful = but((p) => ({
  preview: (d: Draft) => {
    const v = p.preview(d),
      hurts = d.do === 'open' && Number(sizeOf(d) ?? 0) > 13;
    return !hurts
      ? v
      : {
          ...v,
          impact: {
            status: 'danger',
            unknownReasons: [],
            withdrawableBefore: '500',
            withdrawableAfter: '400',
            tradesInDanger: [
              {
                market: 'SOL-PERP',
                side: 'long',
                liqBefore: '50',
                liqAfter: '140',
                roomBefore: '0.6',
                roomAfter: '0.05',
                reasons: ['near_liquidation'],
              },
            ],
            billsInDanger: [],
            smallestCut: { is: 'cut', maxSafeSize: '0.12', minCutBase: '1', minCutQuote: '10', belowMinOrder: false },
          },
        };
  },
}));
/** Two scans of the markets that have a name. */
const scanning = but(() =>
  keeps({
    'desk:scans': ['Fast', 'Quiet'].map((name, i) => ({
      id: name,
      name,
      set: { span: 1, floor: 1e6, when: [{ of: 'day', way: i ? 'most' : 'least', than: 1 }] },
    })),
  }),
);
/** Whose account is frozen, and who has something new to read. */
const frozen = but((p) => ({
  person: partial({ standing: live({ is: 'frozen' } as never), can: () => false }) as never,
  daily: { ...p.daily!, inbox: { ...live({ list: [], unread: 2 }), arrives: () => () => undefined } as never },
}));
/** Whose order is sized by what it may lose, with a stop that says how much that is. */
const cautious = but((p) => ({
  ...keeps({ 'desk:order-unit': 'loss', 'phone:order-unit': 'loss' }),
  preview: (d: Draft) => ({ ...p.preview(d), ...(d.do === 'open' ? { ifStop: '-7', filled: { ifStop: '-7', ifTarget: '9' } } : {}) }),
}));
/** The same, sized by its worth: a table beside the ticket tries other stops. */
const studied = but((p) => ({ preview: cautious(p).preview }));
/** Whose own trades can be played back. */
const replayed = but((p) => ({
  ...recorded(p),
  replay: { ...recorded(p).replay!, ownAccount: async () => ({}) as never, ownOwner: live({ address: G, unknown: false }) } as never,
}));
/** Whose last trade has just ended with a loss. */
const LOST = (p: Plug): Plug => replayed(but(() => ({ trades: live([trade('c8', 'BTC', 0, '-25'), ...trades]) }))(p));
/** Who has too little left for any order. */
const poor = but(() => ({ account: live({ ...account, free: '1' }) }));
/** What each kind of market costs, what an account holds back, and an answer that came late. */
const priceless = but((p) => ({
  became: live([{ market: 'ETH-PERP', at: NOW - 60_000, words: 'Your ETH order arrived after all.', reached: true }]),
  money: {
    ...p.money!,
    fees: live({
      trading: [
        {
          name: 'Perps',
          markets: ['BTC-PERP', 'ETH-PERP'],
          now: { exchange: '0.00045', ours: '0.0001' },
          waits: { exchange: '0.00015', ours: '0.0001' },
        },
        {
          name: 'Perps',
          markets: ['SOL-PERP', 'DOGE-PERP'],
          now: { exchange: '0.0009', ours: '0.0001' },
          waits: { exchange: '0.0003', ours: '0.0001' },
        },
        { name: 'Spot', markets: ['ETH-USDC'], now: { exchange: '0.0007', ours: '0.0001' }, waits: { exchange: '0.0004', ours: '0.0001' } },
      ],
      volume: '10',
      next: null,
      agreed: null,
    }) as never,
    places: live([
      {
        ...place('trading', 'Trading', '4150'),
        mayLeave: '400',
        stuck: [
          {
            why: 'positions',
            words: 'Holds your trades',
            amount: '65',
            parts: [
              { id: 'k1', words: 'BTC long 5×', market: 'BTC-PERP', amount: '60', free: { words: 'Close it', draft: CLOSE } },
              { id: 'k3', words: 'Kept for fees', market: null, amount: '5', free: null },
            ],
          },
          {
            why: 'orders',
            words: 'Holds your orders',
            amount: '20',
            parts: [
              {
                id: 'k2',
                words: 'Buy 1 SOL at 111',
                market: 'SOL-PERP',
                amount: '20',
                free: { words: 'Cancel it', draft: { do: 'cancel', orders: ['o3'] } },
              },
            ],
          },
        ],
      },
      place('wallet', 'Your wallet', '60020'),
      place('spending', 'Spending', '80'),
    ] as never),
  },
}));
/** Whose danger on a coin has a repair of its own, which isn't the half that can be closed there anyway. */
const repaired = but((p) => ({
  ...switched(worried(p)),
  dangers: live([
    {
      kind: 'crash',
      market: 'SOL-PERP',
      words: 'SOL falls far in a crash',
      cost: null,
      title: 'SOL falls far',
      fix: { do: 'protect', market: 'SOL-PERP', stop: '140', target: 'keep' },
    },
    {
      kind: 'near liquidation',
      market: 'ETH-PERP',
      words: 'ETH is 1% from its end',
      cost: null,
      title: 'ETH is near its end',
      fix: { do: 'close', market: 'ETH-PERP', share: '0.25', kind: 'market' },
    },
    { kind: 'funding', market: 'BTC-PERP', words: 'BTC costs a lot to hold', cost: null, title: 'BTC costs a lot', fix: null },
  ] as never),
}));
/** Who closed a trade with a win while their safe money is whole: the rest may go there too. */
const winner = but((p) => {
  const safe = worried(p).safeMoney!,
    status = safe.status.read();
  return {
    safeMoney: {
      ...safe,
      status: live({ ...(status.is === 'known' ? status.value : {}), covered: true, shortfall: '0', moveOffer: null } as never),
      line: live({
        moment: 'win',
        words: 'You made $50.00. Keep some of it?',
        button: 'Move $130 to your wallet',
        press: SAFE_MOVE,
      } as never),
    },
  };
});
/** Whose coin lies in the wallet and in trading. */
const twice = but((p) => {
  const plug = seller(p),
    all = plug.holdings!.read();
  return {
    ...plug,
    holdings: live([
      ...(all.is === 'known' ? all.value : []),
      ...(all.is === 'known' ? all.value.filter((h) => h.asset === 'DOGE').map((h) => ({ ...h, where: 'trading', free: h.amount })) : []),
    ] as never),
  };
});
/** Whose list of what happened is longer than one page, and has more behind it. */
const longer = but((p) => {
  const many = Array.from({ length: 70 }, (_, i) => line(`x${i}`, 'DOGE', `Something small ${i + 1}`, i + 1));
  return {
    money: {
      ...p.money!,
      activity: ((...x: Parameters<NonNullable<Plug['money']>['activity']>) => {
        const was = p.money!.activity(...x),
          now = was.read();
        return {
          ...was,
          ...live({ gaps: [], ...(now.is === 'known' ? now.value : {}), lines: many, rows: many, more: true }),
          older: async () => void calls.push('older'),
        };
      }) as never,
    },
  };
});
/** Who can pay by name, and hasn't yet. */
const named_ = but(() => ({
  pay: partial({
    here: live(true),
    now: live({ me: { handle: 'ada', name: null }, most: '100' } as never),
    people: live([]),
    items: live([]),
    elsewhere: live([]),
    came: live(null),
    look: () => [],
  }) as never,
}));
/** Whose one trade has all its protection, and whose account asks for nothing. */
const atRest = but((p) => ({
  positions: live([position('ETH', 'long', { stop: exit('s1', '2700', '-60'), target: exit('t1', '3600', '120') })]),
  orders: live([]),
  dangers: live([]) as never,
  safeMoney: undefined as never,
  money: quiet(p).money!,
  daily: { ...p.daily!, todo: live([]) } as never,
}));
/** Who said what a day may lose at most, or that it is enough for today. */
const limited = (more: object) =>
  but((p) => ({
    rest: {
      ...p.rest,
      rules: live({ ...(NO_RULES as object), dayLoss: { now: { most: '100' }, coming: null }, ...more } as never),
    } as never,
  }));
const LIMITS = [
  limited({}),
  limited({ done: NOW + HOUR }),
  limited({ dayLoss: { now: null, coming: { to: { most: '100' }, at: NOW + HOUR } } }),
];
/** Whose safe money can’t be read just now. */
const unreadable = but((p) => ({
  safeMoney: {
    ...worried(p).safeMoney!,
    status: cell<never>({ is: 'unknown', why: 'Your safe money can’t be read.' } as never),
    retry: () => void calls.push('retry'),
  },
}));
/** Who may only look at a public account. */
const reader = but(() => ({
  look: async (x: string) => (calls.push(`look ${x}`), null) as never,
  examples: [{ name: 'An example', address: G }] as never,
}));
/** Whose order is larger than what is free. */
const tight = but((p) => ({
  preview: (d: Draft) => ({ ...p.preview(d), problems: [{ weight: 'stops', words: 'That is more than is free.', fits: '12' }] }) as never,
}));
/** Every market with the lowest and the highest price of its day. */
const ranged = but(() => ({
  quotes: live(
    Object.fromEntries(
      Object.entries(quotes).map(([k, q]) => [k, { ...q, low24h: String(Number(q.mark) * 0.9), high24h: String(Number(q.mark) * 1.1) }]),
    ),
  ) as never,
}));
/** A day in which every market moved, hour by hour. */
const lively = but(() => {
  const now = Math.floor(NOW / HOUR) * HOUR,
    hours = Array.from({ length: 26 }, (_, i) => ({ t: now - (25 - i) * HOUR, o: 100 + i, h: 103 + i, l: 99 + i, c: 101 + i, v: 5 }));
  return { lately: live(Object.fromEntries(markets.map((m) => [m.id, hours]))) as never };
});
/** Whose move would leave less than their bills outside trading. */
const dipping = but((p) => ({
  safeMoney: {
    ...worried(p).safeMoney!,
    checkMove: () =>
      ({
        is: 'dip',
        dipAmount: '50',
        outsideBefore: '200',
        outsideAfter: '150',
        afterLoss: false,
        holdMs: 650,
        line: { words: 'That leaves less than your bills.', button: 'Move it to your wallet' },
        why: null,
      }) as never,
  },
}));
/** Whom we offer play dollars, who can pay out of two places and has an address to be paid at. */
const generous = but((p) => ({
  mode: 'practice',
  runs: { now: live({ now: { worth: '5000', coins: [] }, add: { least: '100', most: '1000' }, least: '1000' }) } as never,
  money: {
    ...p.money!,
    pretend: async (what: string) => (calls.push(`pretend ${what}`), { ok: true }) as never,
    ways: live([
      { ...way('outside', 'wallet'), address: G, network: 'Base' },
      way('wallet', 'trading'),
      way('trading', 'wallet'),
      way('wallet', 'somebody'),
      way('trading', 'somebody'),
      { ...way('wallet', 'somebody'), asset: 'DOGE' },
      way('wallet', 'spending'),
    ] as never),
  },
}));
/** Whose every order brings another trade near its end. */
const pricey = but((p) => {
  const { impact } = harmful(p).preview({ ...TAKEN, size: { in: 'quote', amount: '1000' } } as Draft);
  return { preview: (d: Draft) => ({ ...p.preview(d), impact }) as never };
});
/** Whose trade in BTC costs a lot to hold, which is only advice. */
const advised = but(() => ({
  positions: live([position('BTC', 'long')]),
  dangers: live([
    { kind: 'funding', market: 'BTC-PERP', words: 'BTC costs a lot to hold', cost: null, title: 'BTC costs a lot', fix: null },
  ] as never),
}));
/** Whose trade in SOL has nothing under it. */
const naked = but(() => ({
  positions: live([position('SOL', 'long', { stop: null, target: null, guards: [], guardsRead: 'known' } as never)]),
}));
/** What an answer of before says of each kind of order. */
type Out = Parameters<typeof PastReceipt>[0]['kept']['out'];
const parts2 = (state: 'done' | 'refused' | 'unanswered') =>
  ['BTC', 'ETH'].map((c, i) => ({ market: `${c}-PERP`, words: `${c} ${state}`, state: i ? state : ('done' as const) }));
const accepted = (more: object = {}) =>
  ({ result: 'accepted', filled: '1', price: '3000', orders: ['x1'], protected: false, left: null, ...more }) as Out;
/** The desk finds a receipt under the account it belongs to, so none is open before that is known, and another account opens its own. */
function Whose({ children }: { children: ReactNode }): ReactNode {
  const whose = useAccountScope();
  return whose && <React.Fragment key={whose}>{children}</React.Fragment>;
}
const RECEIPTS: [string, Draft, Out][] = [
  ['a close', { ...CLOSE, market: 'ETH-PERP' }, accepted()],
  [
    'a trade without its stop',
    { ...TAKEN, market: 'ETH-PERP', side: 'short', stop: '3100' } as Draft,
    accepted({ left: { side: 'short', size: '2' } }),
  ],
  ['a close of all', { do: 'close all' } as Draft, accepted({ parts: parts2('refused') })],
  ['a cancel of all', { do: 'cancel', orders: 'all' } as Draft, accepted({ parts: parts2('unanswered') })],
  ['a trade turned round', { do: 'flip', market: 'BTC-PERP' } as Draft, accepted({ left: { side: 'short', size: '2' } })],
  ['a refusal', TAKEN, { result: 'refused', code: 'TEST', words: 'The exchange said no.' } as never],
  ['no answer', TAKEN, { result: 'unanswered', words: 'It may have gone out.' } as never],
];
const hands = partial<Hands>({
  press: (market, price, side) => void opened.push({ market, price, side }),
  review: (draft) => void opened.push({ k: 'sure', draft }),
  open: (what) => void opened.push({ edit: what }),
  find: (words) => void opened.push({ find: words }),
  held: live(null),
});
const Box = ({ of }: { of: () => ReactNode }): JSX.Element => <>{of()}</>;
/** Each box is a screen of its own here, so on the whole desk what is in it is only drawn where the desk itself needs it. */
const views = new Map(parts.map((x) => [x.kind, x.view]));
let boxesFull: boolean | readonly string[] = false;
for (const x of parts)
  if (!['chart', 'ticket'].includes(x.kind)) {
    const view = x.view;
    x.view = (p) => ((typeof boxesFull === 'boolean' ? boxesFull : boxesFull.includes(x.kind)) ? view(p) : <section className="panel" />);
  }
const boxed = (x: (typeof parts)[number]): JSX.Element => (
  <Box
    key={x.kind}
    of={() =>
      views.get(x.kind)!({
        id: 'b',
        market: 'ETH-PERP',
        show: (market: string) => void opened.push({ market }),
        w: 1200,
        h: 700,
        chosen: x.first,
        choose: (c: unknown) => void opened.push({ choose: c }),
      } as never)
    }
  />
);
const SCREENS: Screen[] = [
  ['mac home', null, (p) => mac(<GlassHome dock={null} under={false} />, p)],
  ['mac markets', 'BTC', (p) => mac(<MarketsRoom trail={[]} {...way0} />, p)],
  ['mac money', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, p)],
  ...([{ k: 'place', where: 'trading' }] as Page[]).map((x): Screen => [
    `mac money ${say(x)}`,
    null,
    (p) => mac(<MoneyRoom trail={[x]} {...way0} />, p),
  ]),
  ['mac colours', null, (p) => mac(<Tuner shut={way0.shut} />, p)],
  ['mac activity', null, (p) => mac(<ActivityRoom trail={[]} {...way0} />, p)],
  ...[...LISTS, ...FORMS].map((x): Screen => [
    `mac ${say(x)}`,
    coinOf(x),
    (p) => mac(<Stage trail={[x]} {...way0} />, p),
    (p) => mac(<Stage trail={[other(x)]} {...way0} />, p),
  ]),
  ...AFTER.flatMap((x, i): Screen[] => [
    [`mac after ${x.k} ${i}`, null, (p) => mac(<Stage trail={[x]} {...way0} />, p)],
    [`phone after ${x.k} ${i}`, null, (p) => mac(sheet(x), p)],
  ]),
  ...LISTS.map((x): Screen => [
    `columns ${say(x)}`,
    coinOf(x),
    (p) => mac(<PageOf page={x} />, p),
    (p) => mac(<PageOf page={other(x)} />, p),
  ]),
  ['columns yours', 'BTC', (p) => mac(<Yours a={assets[0]!} rows={40} />, p), (p) => mac(<Yours a={assets[1]!} rows={40} />, p)],
  ['columns yours, owned', 'DOGE', (p) => mac(<Yours a={assets[3]!} rows={40} />, p), (p) => mac(<Yours a={assets[1]!} rows={40} />, p)],
  ['columns moves', null, (p) => mac(<Moves a={assets[0]!} />, p), (p) => mac(<Moves a={assets[1]!} />, p)],
  ['columns head', null, (p) => mac(<Head name="Bitcoin" press={() => void opened.push({ k: 'coin', id: 'BTC' })} />, p)],
  ['phone home', null, (p) => mac(<PhoneHome under={false} />, p)],
  ['mac home of a visitor', null, (p) => mac(<GlassHome dock={null} under={false} />, visitor(p))],
  ['mac home of a visitor who imports', null, (p) => mac(<GlassHome dock={null} under={false} />, importing(visitor(p)))],
  ['phone home of a visitor', null, (p) => mac(<PhoneHome under={false} />, visitor(p))],
  ['mac activity without moves', null, (p) => mac(<ActivityRoom trail={[]} {...way0} />, idle(p))],
  ['phone activity without moves', null, (p) => mac(<PhoneActivity />, idle(p))],
  ['mac money without moves', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, quiet(p))],
  ['phone money without moves', null, (p) => mac(<PhoneMoney />, quiet(p))],
  ['phone markets', null, (p) => mac(<PhoneMarkets />, p)],
  ['phone money', null, (p) => mac(<PhoneMoney />, p)],
  ['phone activity', null, (p) => mac(<PhoneActivity />, p)],
  ...[...FORMS, { k: 'sell', id: 'SOL' } as Any, { k: 'close', id: 'BTC', market: 'BTC-PERP' } as Any].map((x): Screen => [
    `phone ${say(x)}`,
    coinOf(x),
    (p) => mac(sheet(x), p),
    (p) => mac(sheet(other(x)), p),
  ]),
  ['desk', null, desktop],
  ...(['mac', 'phone'] as const).flatMap((where): Screen[] => {
    const at = (x: Page, p: Plug): JSX.Element => mac(where === 'mac' ? <Stage trail={[x]} {...way0} /> : sheet(x), p);
    return [
      [`${where} sale out of the wallet`, 'DOGE', (p) => at({ k: 'swap', id: 'DOGE', way: 'sell' }, seller(p))],
      [`${where} look at a sale`, 'DOGE', (p) => at({ k: 'suresell', ask: { asset: 'DOGE', amount: '50' } }, seller(p))],
      [`${where} trade of somebody else`, 'ETH', (p) => at({ k: 'taken' }, invited(p))],
      [`${where} trade that is over`, 'DOGE', (p) => at({ k: 'taken' }, over(p))],
      [`${where} add without moves`, null, (p) => at({ k: 'add' }, quiet(p))],
      [`${where} trade as a link`, 'ETH', (p) => at({ k: 'share', market: 'ETH-PERP' }, p)],
      [
        `${where} order without an answer`,
        'ETH',
        (p) => at({ k: 'lost', market: 'ETH-PERP', since: NOW - HOUR, words: 'No answer came.' }, p),
      ],
    ];
  }),
  ['columns since you left', null, (p) => mac(<PageOf page={{ k: 'away' }} />, returned(p))],
  ['mac home with coins to buy', null, (p) => mac(<GlassHome dock={null} under={false} />, offered(p))],
  ['phone home with coins to buy', null, (p) => mac(<PhoneHome under={false} />, offered(p))],
  ['mac home of a large account', null, (p) => mac(<GlassHome dock={null} under={false} />, rich(p))],
  ['phone home of a large account', null, (p) => mac(<PhoneHome under={false} />, rich(p))],
  ['mac money of a large account', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, rich(p))],
  ['phone money of a large account', null, (p) => mac(<PhoneMoney />, rich(p))],
  ['phone activity of a large account', null, (p) => mac(<PhoneActivity />, rich(p))],
  ['desk settings', null, (p) => desk(<TicketOptions />, p)],
  ['mac activity of a beginner', null, (p) => mac(<ActivityRoom trail={[]} {...way0} />, starter(p))],
  ['desk after a trade', null, (p) => desktop(closed(p))],
  ['desk positions of its own margin', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, alone(p))],
  ['mac margin of its own', 'ETH', (p) => mac(<Stage trail={[MARGIN]} {...way0} />, alone(p))],
  ['phone margin of its own', 'ETH', (p) => mac(sheet(MARGIN), alone(p))],
  [
    'mac a page over two others',
    null,
    (p) => mac(<Stage trail={[{ k: 'worth' }, { k: 'coin', id: 'BTC' }, { k: 'deal', market: 'BTC-PERP', id: 'c2' }]} {...way0} />, p),
  ],
  ['desk first trade', null, (p) => desk(<FirstSteps orders={false} />, newcomer(p))],
  ['desk first order', null, (p) => desk(<FirstSteps orders />, newcomer(p))],
  ['desk first steps of a guest', null, (p) => desk(<FirstSteps orders={false} guest />, visitor(p))],
  ['desk empty watchlist', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'watchlist').map(boxed)}</>, listless(p))],
  ['desk next trade', null, (p) => desk(<FirstSteps orders={false} held="ETH-PERP" />, p)],
  [
    'desk window of a trade',
    'ETH',
    (p) =>
      desk(
        <Edit
          item={position('ETH', 'short', {
            marginMode: 'isolated',
            guards: [{ orderId: 's2', kind: 'stop', trigger: '3100', covers: '2', state: 'armed', rests: 'exchange' }],
          })}
        />,
        p,
      ),
  ],
  ['desk window of an order', 'ETH', (p) => desk(<Edit item={orders[4]!} />, p)],
  ['desk window of a margin', 'ETH', (p) => desk(<EditMargin r={position('ETH', 'short', { marginMode: 'isolated' })} />, alone(p))],
  ['desk window of the risks', null, (p) => desk(<Risk />, p)],
  ['desk orders that wait', null, (p) => desk(<>{parts.filter((x) => x.kind === 'orders').map(boxed)}</>, waiting(p))],
  ['desk last positions', null, (p) => desk(<LastPositions rows={positions} />, p)],
  ['desk last orders', null, (p) => desk(<LastOrders rows={orders} />, p)],
  ['desk lists', null, (p) => desk(<Lists daily={p.daily!} />, p)],
  ...parts.filter((x) => x.kind !== 'chart').map((x): Screen => [`desk ${x.kind}`, x.market ? 'ETH' : null, (p) => desk(boxed(x), p)]),
  ['desk ticket in danger', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, inDanger(p))],
  [
    'desk first trade beside its ticket',
    'ETH',
    (p) =>
      desk(
        <>
          {parts.filter((x) => x.kind === 'ticket').map(boxed)}
          <FirstSteps orders={false} />
        </>,
        newcomer(p),
      ),
  ],
  // ---- the same rooms while something asks for attention, or somebody else's account is looked at
  ['phone home in danger', null, (p) => mac(<PhoneHome under={false} />, switched(worried(p)))],
  ['mac money that isn’t safe', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, switched(worried(p)))],
  ['phone money that isn’t safe', null, (p) => mac(<PhoneMoney />, switched(worried(p)))],
  ['phone activity to ask', null, (p) => mac(<PhoneActivity />, worried(p))],
  ...(['ETH', 'SOL'] as const).flatMap((id): Screen[] => [
    [`mac coin ${id} in danger`, id, (p) => mac(<Stage trail={[{ k: 'coin', id }]} {...way0} />, worried(p))],
    [`phone coin ${id} in danger`, id, (p) => mac(sheet({ k: 'coin', id }), worried(p))],
  ]),
  [
    'mac read my trading',
    null,
    (p) =>
      mac(
        <GoIs.Provider value={(page) => void opened.push(page)}>
          <div className="palette">
            <input aria-label="Search" />
          </div>
          <ReadSum />
        </GoIs.Provider>,
        worried(p),
      ),
  ],
  ['desk window of the risks in danger', null, (p) => desk(<Risk />, worried(p))],
  ['desk in danger', null, (p) => desk(<>{parts.filter((x) => ['positions', 'account'].includes(x.kind)).map(boxed)}</>, worried(p))],
  ['desk of somebody else', null, (p) => desktop(onlooker(p))],
  ['desk of a borrowed account', null, (p) => desktop(borrower(p))],
  [
    'desk orders that are ready',
    null,
    (p) => desk(<>{parts.filter((x) => ['orders', 'positions'].includes(x.kind)).map(boxed)}</>, readied(p)),
  ],
  ['desk of an old receipt', null, (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, receipted(p))],
  ['desk without its stop', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, bared(p))],
  ['desk after a night', null, (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, absent(p))],
  ['desk ticket after money left', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, switched(smaller(p)))],
  [
    'phone trade after money left',
    'BTC',
    (p) => mac(sheet({ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' }), switched(smaller(p))),
  ],
  ['desk of a recorded hour', 'BTC', (p) => desk(<ThenDesk />, recalled(p))],
  [
    'desk of a guest with a recorded hour',
    null,
    (p) => desk(<>{parts.filter((x) => ['positions', 'account'].includes(x.kind)).map(boxed)}</>, visitor(recorded(p))),
  ],
  ['phone ten minutes', 'BTC', (p) => mac(<Ten plug={visitor(recorded(p))} />, visitor(recorded(p)))],
  ['phone ten minutes that didn’t come', null, (p) => mac(<Ten plug={unrecorded(p)} />, unrecorded(p))],
  ...(['mac', 'phone'] as const).map((where): Screen => [
    `${where} name for somebody`,
    null,
    (p) => mac(<Called address={G} className="" wrong={(w) => <p>{w}</p>} />, namer(p)),
  ]),
  ['desk first order with prices', null, (p) => desk(<FirstSteps orders />, newcomer(priced(p)))],
  ...(['mac', 'phone'] as const).flatMap((where): Screen[] => {
    const at = (x: Page, p: Plug): JSX.Element => mac(where === 'mac' ? <Stage trail={[x]} {...way0} /> : sheet(x), p);
    return [
      [`${where} trade that hurts`, 'BTC', (p) => at({ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' }, harmful(p))],
      [
        `${where} look at a trade that hurts`,
        'BTC',
        (p) => at({ k: 'sure', draft: { ...TAKEN, market: 'BTC-PERP' } as Draft }, harmful(p)),
      ],
    ];
  }),
  ['desk ticket that hurts', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, harmful(p))],
  ['phone home of a guest with an offer', null, (p) => mac(<PhoneHome under={false} />, guest(p))],
  ['phone home of a guest who has done it', null, (p) => mac(<PhoneHome under={false} />, guest(p, true))],
  ['desk of a guest with an offer', null, (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, guest(p))],
  ['desk of a guest who has done it', null, (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, guest(p, true))],
  [
    'desk boxes of a visitor',
    null,
    (p) => desk(<>{parts.filter((x) => ['exposure', 'account', 'history', 'orders'].includes(x.kind)).map(boxed)}</>, ranged(visitor(p))),
  ],
  ...RECEIPTS.map(([name, draft, out]): Screen => [
    `desk receipt of ${name}`,
    null,
    (p) =>
      desk(
        <Whose>
          <PastReceipt
            kept={
              {
                at: NOW - HOUR,
                out,
                sealed: { id: 'r1', draft, preview: { ...p.preview(draft), effect: 'closes' }, words: '', until: NOW },
              } as never
            }
            close={() => void opened.push('shut')}
          />
        </Whose>,
        p,
      ),
  ]),
  ['desk ticket by loss', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, switched(cautious(p)))],
  [
    'desk stops to try',
    'ETH',
    (p) =>
      desk(
        <>
          {parts.filter((x) => x.kind === 'ticket').map(boxed)}
          <FirstSteps orders={false} />
        </>,
        newcomer(studied(p)),
      ),
  ],
  ['desk first trade without money', null, (p) => desk(<FirstSteps orders={false} />, newcomer(poor(p)))],
  [
    'desk price of another market',
    'SOL',
    (p) =>
      desk(
        <PriceFrom
          price="151"
          market="SOL-PERP"
          from="ETH-PERP"
          take={() => void opened.push({ market: 'SOL-PERP' })}
          keep={() => void opened.push('shut')}
        />,
        p,
      ),
  ],
  ...(['mac', 'phone'] as const).map((where): Screen => [
    `${where} trade that lost`,
    'BTC',
    (p) =>
      mac(
        where === 'mac' ? (
          <Stage trail={[{ k: 'deal', market: 'BTC-PERP', id: 'c2' }]} {...way0} />
        ) : (
          sheet({ k: 'deal', market: 'BTC-PERP', id: 'c2' })
        ),
        replayed(p),
      ),
  ]),
  ...(['ETH', 'BTC', 'SOL'] as const).flatMap((id): Screen[] => [
    [`mac coin ${id} in danger`, id, (p) => mac(<Stage trail={[{ k: 'coin', id }]} {...way0} />, repaired(p))],
    [`phone coin ${id} in danger`, id, (p) => mac(sheet({ k: 'coin', id }), repaired(p))],
  ]),
  ...(['mac', 'phone'] as const).flatMap((where): Screen[] => {
    const at = (x: Page, p: Plug): JSX.Element => mac(where === 'mac' ? <Stage trail={[x]} {...way0} /> : sheet(x), p);
    return [
      [`${where} sale of what lies in two places`, 'DOGE', (p) => at({ k: 'swap', id: 'DOGE', way: 'sell' }, twice(p))],
      [
        `${where} money after a win`,
        null,
        (p) => mac(where === 'mac' ? <MoneyRoom trail={[]} {...way0} /> : <PhoneMoney />, switched(winner(p))),
      ],
    ];
  }),
  ['phone activity that goes on', null, (p) => mac(<PhoneActivity />, longer(p))],
  ['mac activity that goes on', null, (p) => mac(<ActivityRoom trail={[]} {...way0} />, longer(p))],
  ['phone money by name', null, (p) => mac(<PhoneMoney />, named_(p))],
  ['phone home at rest', null, (p) => mac(<PhoneHome under={false} />, atRest(p))],
  ...LIMITS.map((of, i): Screen => [`desk day limit ${i}`, null, (p) => desk(<LeftToday />, of(p))]),
  ...(['Moved', 'Guarded', 'Laddered'] as const).map((what): Screen => [
    `desk after many: ${what}`,
    null,
    (p) => {
      const out = accepted({ parts: parts2('refused') }) as never,
        close = (): void => void opened.push('shut');
      return desk(
        what === 'Moved' ? (
          <Moved out={out} close={close} />
        ) : what === 'Guarded' ? (
          <Guarded out={out} list={[]} close={close} />
        ) : (
          <Laddered
            out={out}
            close={close}
            sealed={
              {
                id: 'r1',
                draft: { do: 'ladder', market: 'ETH-PERP', count: 2, stop: 'none', target: 'none' },
                preview: {},
                words: '',
                until: NOW,
              } as never
            }
          />
        ),
        p,
      );
    },
  ]),
  ...(['3100', '2900'] as const).map((price): Screen => [
    `phone price ${price} held`,
    'ETH',
    (p) => {
      const of = (): Parameters<typeof There>[0] => {
        const spot = makeSpot();
        spot.set(price);
        return { a: assetOf(COINS[1]), market: 'ETH-PERP', spot };
      };
      return mac(
        <>
          <There {...of()} />
          <ThereActs {...of()} at={0} or={null} />
        </>,
        p,
      );
    },
  ]),
  ['desk after a trade that lost', null, (p) => desktop(LOST(p))],
  [
    'desk what a lost trade says',
    null,
    (p) =>
      desk(
        <>
          <TradeReceipt trade={trade('c8', 'BTC', 0, '-25')} />
          <LastTrade open={(kind) => void opened.push({ open: kind })} />
        </>,
        LOST(p),
      ),
  ],
  [
    'desk boxes in tabs',
    null,
    (p) => (
      <FrameContext value={{ tabs: <i />, menu: null } as never}>
        {desk(<>{parts.filter((x) => ['trades', 'watchlist', 'book'].includes(x.kind)).map(boxed)}</>, p)}
      </FrameContext>
    ),
  ],
  ['mac trade that is open', 'BTC', (p) => mac(<Stage trail={[{ k: 'deal', market: 'BTC-PERP', id: null } as never]} {...way0} />, p)],
  ['phone trade that is open', 'BTC', (p) => mac(sheet({ k: 'deal', market: 'BTC-PERP', id: null } as never), p)],
  ...(
    [
      { k: 'shift', from: 'wallet', to: 'trading' },
      { k: 'suremoney', draft: SAFE_MOVE },
    ] as Page[]
  ).flatMap((x): Screen[] => [
    [`mac ${x.k} that takes too much`, null, (p) => mac(<Stage trail={[x]} {...way0} />, switched(dipping(p)))],
    [`phone ${x.k} that takes too much`, null, (p) => mac(sheet(x), switched(dipping(p)))],
  ]),
  [
    'mac money in trading, none',
    null,
    (p) =>
      mac(<MoneyRoom trail={[{ k: 'place', where: 'trading' }]} {...way0} />, {
        ...p,
        money: {
          ...p.money!,
          places: live([
            { ...place('trading', 'Trading', '0'), read: 'known', mayLeave: '0', stuck: [] },
            place('wallet', 'Your wallet', '60020'),
          ] as never),
        },
      }),
  ],
  ['mac money and what holds it', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, priceless(p))],
  ['phone money and what holds it', null, (p) => mac(<PhoneMoney />, priceless(p))],
  ['mac coin ETH after a late answer', 'ETH', (p) => mac(<Stage trail={[{ k: 'coin', id: 'ETH' }]} {...way0} />, priceless(p))],
  ['desk share of a trade', 'ETH', (p) => desk(<Share row={positions[1]!} />, p)],
  ['desk trade of somebody else', 'ETH', (p) => desk(<TheirTrade raw="https://trade.example/theirs" />, p)],
  ['desk of a frozen account', null, (p) => desktop(frozen(p))],
  ['mac money that can’t be read', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, switched(unreadable(p)))],
  ['phone money that can’t be read', null, (p) => mac(<PhoneMoney />, switched(unreadable(p)))],
  [
    'desk account of a visitor who may look',
    null,
    (p) => desk(<>{parts.filter((x) => x.kind === 'account').map(boxed)}</>, reader(visitor(p))),
  ],
  ['desk ticket of one that takes too much', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, tight(p))],
  ['desk markets beside each other', null, (p) => desk(boxed({ kind: 'relative' } as never), lively(p))],
  [
    'desk after a long night',
    null,
    (p) =>
      desk(
        <>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>,
        absent(
          but(() => ({
            trades: live(
              ['a', 'b', 'c', 'd', 'e'].map((x, i) => trade(x, ['SOL', 'ETH', 'BTC', 'DOGE', 'ARB'][i]!, i + 1, String(20 + i))),
            ),
          }))(p),
        ),
      ),
  ],
  [
    'desk markets, many',
    null,
    (p) => desk(<>{parts.filter((x) => ['markets', 'exposure', 'watchlist'].includes(x.kind)).map(boxed)}</>, crowd(p)),
  ],
  ['desk book and trades in one', 'ETH', (p) => desk(<Flow m={markets.find((m) => m.id === 'ETH-PERP')!} wide={false} />, p)],
  ['mac money of one who can pay out of two places', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, generous(p))],
  ...([{ k: 'add' }, { k: 'send', to: G, name: 'Grace' }, { k: 'people' }] as Page[]).map((x): Screen => [
    `mac ${x.k} out of two places`,
    null,
    (p) => mac(<Stage trail={[x]} {...way0} />, generous(p)),
  ]),
  [
    'mac money whose ways are elsewhere',
    null,
    (p) =>
      mac(
        <HouseIs.Consumer>
          {(house) => (
            <HouseIs.Provider value={{ ...house, elsewhere: () => 'x' } as never}>
              <MoneyRoom trail={[]} {...way0} />
            </HouseIs.Provider>
          )}
        </HouseIs.Consumer>,
        p,
      ),
  ],
  ['mac swap that hurts another trade', 'SOL', (p) => mac(<Stage trail={[{ k: 'swap', id: 'SOL', way: 'buy' }]} {...way0} />, pricey(p))],
  ['phone buy that hurts another trade', 'SOL', (p) => mac(sheet({ k: 'buy', id: 'SOL' } as never), pricey(p))],
  ['mac activity after a trade that lost', null, (p) => mac(<ActivityRoom trail={[]} {...way0} />, replayed(p))],
  [
    'desk what a won trade says',
    null,
    (p) =>
      desk(
        <LastTrade
          open={(kind) => void opened.push({ open: kind })}
          win={told({ do: 'open money' } as never, 'You won.', 'Move it', 'win')}
        />,
        but(() => ({ trades: live([trade('c8', 'BTC', 0, '25'), ...trades]) }))(p),
      ),
  ],
  ['phone sale out of either place', 'DOGE', (p) => mac(sheet({ k: 'sell', id: 'DOGE' } as never), twice(p))],
  ['phone coin BTC with advice', 'BTC', (p) => mac(sheet({ k: 'coin', id: 'BTC' }), advised(p))],
  ['mac coin BTC with advice', 'BTC', (p) => mac(<Stage trail={[{ k: 'coin', id: 'BTC' }]} {...way0} />, advised(p))],
  ['desk ticket of a borrowed account', 'ETH', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, borrower(p))],
  ['desk account and an example', null, (p) => desk(<>{parts.filter((x) => x.kind === 'account').map(boxed)}</>, reader(p))],
];

// ---- what somebody reads on a button, and what that has to lead to
const wordsOf = seenAt(new WeakMap<Element, [number, string]>(), (el: Element): string => {
  const out: string[] = [];
  const walk = (at: Node): void => {
    for (const x of (at as Raw)[NODES!] as Node[])
      if (x.nodeType === 3) out.push(((x as Raw)[DATA!] as string).trim());
      else if (x.nodeType === 1) walk(x);
  };
  walk(el);
  return [...out, el.getAttribute('aria-label') ?? '', el.getAttribute('title') ?? ''].filter(Boolean).join(' ').replace(/\s+/g, ' ');
});
type Thing = [kind: string, id: string, says: RegExp];
const THINGS: Thing[] = [
  ...[...COINS, ...MORE].map(([id, name]): Thing => ['coin', id, new RegExp(`\\b(${id}|${name})\\b`)]),
  ...['Q0', 'Q1', 'Q2'].map((id): Thing => ['coin', id, new RegExp(`\\b${id}\\b`)]),
  ['order', 'o1', /\b51,?000/],
  ['order', 'o2', /\b52,?000/],
  ['order', 'o4', /\b53,?000/],
  ['order', 'o3', /\b111\b/],
  ['order', 'o5', /\b2,?222\b/],
  ['move', 'm1', /\$25\.00/],
  ['move', 'm2', /\$35\.00/],
  ['move', 'm3', /\$45\.00/],
  ['move', 'm4', /\$55\.00/],
  ['move', 'm5', /\$65\.00/],
  ...lines.map((l): Thing => ['line', l.id, new RegExp(l.words)]),
  ['place', 'trading', /\btrading\b/i],
  ['place', 'wallet', /\bwallet\b/i],
  ['place', 'spending', /\bspending\b/i],
  ['paper', '2026-12', /December 2026/],
  ['paper', '2026-11', /November 2026/],
  ['paper', '2026', /(?<!December |November )\b2026\b/],
  ['paper', '2025', /\b2025\b/],
  ['somebody', '0x' + '1'.repeat(40), /\bGrace\b/],
  ['somebody', '0x' + '2'.repeat(40), /\bAlan\b/],
];
const COIN_OF: Record<string, string> = Object.fromEntries(orders.map((o) => [o.id, o.market.split('-')[0]!]));
/** What a line of the account is about: the trade it closed, or the move that brought it. */
const OF_LINE: Record<string, string | null | undefined> = Object.fromEntries(lines.map((l) => [l.id, l.trade ?? l.move]));
const DEALS = new Set([...trades.map((t) => t.id), 'c8', 'c9']);
type Dest = Record<string, unknown> & {
  k?: string;
  id?: string;
  market?: string;
  to?: string;
  draft?: { do?: string; market?: string; share?: string; orders?: string[] };
};
/** What a place is about: each of these has to be what the button names. */
function about(d: Dest): [string, string][] {
  const out: [string, string][] = [],
    small = d['popup'] as Record<'edit' | 'margin' | 'share', { market?: string } | undefined> | string | null | undefined,
    market = d.market ?? d.draft?.market ?? (small instanceof Object ? (small.edit ?? small.margin ?? small.share)?.market : undefined);
  if (market) out.push(['coin', market.split('-')[0]!]);
  else if (d.id && [...COINS, ...MORE].some(([c]) => c === d.id)) out.push(['coin', d.id]);
  if (d.id && ['order', 'move', 'line', 'paper'].includes(d.k!)) out.push([d.k!, d.id]);
  if (Array.isArray(d.draft?.orders)) for (const id of d.draft.orders) out.push(['order', id]);
  if (d.k === 'order') out.push(['coin', COIN_OF[d.id!]!]);
  if (d.k === 'place') out.push(['place', d['where'] as string]);
  if (d.k === 'send' && THINGS.some(([, id]) => id === d.to)) out.push(['somebody', d.to!]);
  return out;
}
const things = new Map<string, Record<string, string[]>>();
/** What these words name, of each kind. */
const thingsIn = (words: string): Record<string, string[]> => {
  let out = things.get(words);
  if (!out) {
    out = {};
    for (const [kind, id, says] of THINGS) if (says.test(words)) (out[kind] ??= []).push(id);
    things.set(words, out);
  }
  return out;
};
const KINDS = ['coin', 'order', 'move', 'line', 'place', 'paper', 'somebody'];
/** For each kind what the nearest words around the button name, and for a coin after all of them what the page is about. Words of half a page name nothing. */
function named(b: Element, page: string | null): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (let el: Element | null = b; el && el !== box.parentElement; el = el.parentElement) {
    const words = wordsOf(el);
    if (words.length > 1500) break;
    for (const k of KINDS) {
      if (out[k]) continue;
      const all = thingsIn(words)[k];
      if (all) out[k] = all;
    }
    if (KINDS.every((k) => out[k])) break;
  }
  if (page) out['coin'] ??= [page];
  return out;
}
const is =
  (k: string, more: object = {}) =>
  (d: Dest): boolean =>
    d.k === k && Object.entries(more).every(([a, v]) => (d as Record<string, unknown>)[a] === v);
const any =
  (...of: ((d: Dest) => boolean)[]) =>
  (d: Dest): boolean =>
    of.some((f) => f(d));
/** On the desk a window for one order or trade opens with it. */
const edited = (d: Dest): unknown => d['edit'] ?? (d['popup'] as { edit?: unknown } | null | undefined)?.edit;
/** Words that mean one thing everywhere. Only a press that opens something is held against them. */
const MEANS: [RegExp, (d: Dest) => boolean][] = [
  [/^U Dollars\b/, any(is('shift'), is('place'))],
  [/^Kept for\b/, is('place')],
  [/\bcancel it\b/i, any((d) => d.draft?.do === 'cancel')],
  [/\bclose it\b/i, any((d) => d.draft?.do === 'close')],
  [/\b(Add|Add money.*|Bringing money in.*)$/, is('add')],
  [/\bSending to somebody\b|^(Send|Send money.*|New|Somebody new.*)$/, any(is('people'), is('send'), (d) => d['part'] === 'send')],
  [/^(\? )?Desk keys$/, any((d) => d['popup'] === 'keyGuide')],
  [/^Change keys/, any((d) => d['popup'] === 'keys')],
  [/\bfor Grace\b/, is('line')],
  [/\b(Grace|Alan)\b|^Go on$/, is('send')],
  [/^At this price\b/, is('alert')],
  [/^(Withdraw|To your wallet|Move (it )?to your wallet)$/, any(is('shift', { to: 'wallet' }), (d) => d['part'] === 'withdraw')],
  [/^(To trading|Move to trading)$/, is('shift', { to: 'trading' })],
  [/\b[Yy]our wallet to trading\b/, any(is('move'), is('shift', { from: 'wallet', to: 'trading' }))],
  [/\b[Tt]rading to your wallet\b/, any(is('move'), is('shift', { from: 'trading', to: 'wallet' }))],
  [/^(U Dollars|[\d.,]+ [A-Z]+) in (trading|your wallet)\b/, is('place')],
  [/^Buy( Buy)?$/, any(is('markets', { buy: true }), is('swap', { way: 'buy' }))],
  [/^Sell( Sell)?$/, any(is('swap', { way: 'sell' }), is('sell'))],
  [/^Long( Long)?$/, is('trade', { side: 'long' })],
  [/^Short( Short)?$/, is('trade', { side: 'short' })],
  [
    /^([A-Z] [A-Z]+ )?((Edit|Move|Set|no) )?(stop loss|auto-buy)\b/i,
    any(is('exit', { what: 'stop' }), (d) => !!edited(d) || !!d.price || d.draft?.do === 'protect'),
  ],
  [/^([A-Z] [A-Z]+ )?((Edit|Move|Set|no) )?(a )?(target|take profit)\b/i, any(is('exit', { what: 'target' }), (d) => !!d.price)],
  [/^(Alert|Set price alert\b.*)$/, is('alert')],
  [/^(Half|Half Close half\b.*|Close half.*)$/, (d) => d.draft?.do === 'close' && d.draft.share === '0.5'],
  [/^(Close|Close Close|Close Click to review\b.*)$/, (d) => d === ('shut' as never) || (d.draft?.do === 'close' && d.draft.share === '1')],
  [/^Close all$/, (d) => d.draft?.do === 'close all'],
  [/^Close part$/, is('close')],
  [/^Cancel all$/, (d) => d.draft?.do === 'cancel' && (d.draft.orders as unknown) === 'all'],
  [/^Cancel\b/, (d) => d.draft?.do === 'cancel' && !!d.draft.orders?.length],
  [/^Edit margin$/, (d) => !!(d['popup'] as { margin?: unknown }).margin],
  [/^Share this trade$/, (d) => !!(d['popup'] as { share?: unknown }).share],
  [/^Close position$/, (d) => d.draft?.do === 'close' && d.draft.share === '1'],
  [/^Reverse\b/, (d) => d.draft?.do === 'flip'],
  [/^Review\b/, any(is('sure'), is('suremoney'))],
  [/^([A-Z] )?(Buy|Sell) [\d.,]+ [A-Z]+\b/, is('order')],
  [/^([A-Z] )?[A-Z]+ funding\b/, is('line')],
  [/\b(Edit exits|Change order)$/, (d) => !!edited(d)],
  [/^Account details\b/, (d) => d['popup'] === 'account'],
  [/^Manage watchlists\b/, (d) => d['popup'] === 'lists'],
  [/^↑ ↓ Markets$/, (d) => d['popup'] === 'watch'],
  [/^Find a market\b|^(1000[^ ]+ )?Change its price\b|\bChange its price$|^[A-Z]+-PERP$/, (d) => d['popup'] === 'search'],
  [/^Money and activity\b/, (d) => d['room'] === 'money'],
  [/^Account and security\b/, (d) => d['room'] === 'account'],
  // Where the coin has a future, the desk opens that one.
  [/^Open on the desk\b/, (d) => d['room'] === 'desk' && d.market!.endsWith('-PERP')],
  [/^Sign in\b/, (d) => (d['room'] === 'door' && d['part'] !== 'new') || d['popup'] === 'signIn'],
  [/^(Create|Open) an account\b/, (d) => d['room'] === 'door' && d['part'] === 'new'],
  [/^(AD )?Home\b/, (d) => d['room'] === 'home'],
  [/^Markets$/, any(is('markets'), (d) => d['room'] === 'markets')],
  [/^Trade with it$|^Buy a coin to own$/, is('markets', { buy: true })],
  [/^Tax reports/, is('taxes')],
  [/^Month by month/, is('months')],
  [/^(What you own|Balances|Allocation|Everything you have|Dollars \$|\d+ more\b)/, is('worth')],
  [/^(In the last 24 hours|Recent transfers|Your trades and other fees|\d+ earlier|See it under Activity)\b/, is('activity')],
  [/^(What )?[Cc]omes next\b/, any(is('next'), (d) => d['part'] === 'next')],
  [/^(Where this money is|Deposit arrives)\b/, is('move')],
  [/^View trade history$/, is('deal')],
  [/^Look at your\b/, is('place')],
  [/^Look at it$/, (d) => !!(d['popup'] as { trade?: string }).trade],
  // The recorded hour, and no other place.
  [
    /^Take over this trade$|^(B )?24 December again\b/,
    any(
      (d) => d['part'] === FIRST,
      (d) => d['at'] === FIRST,
    ),
  ],
  [/^Look at\b/, is('coin')],
  [/^Open market · /, is('coin')],
  [
    /^([A-Z] )?(Bitcoin|Ether|Solana|Dogecoin)\b/,
    any(is('coin'), is('swap', { way: 'buy' }), (d) => (!d.k && !!d.market) || d['back'] === 1),
  ],
  [/\bas a file$/, is('paper')],
  [/^Your own\b.*counted here/, is('money')],
  [/\bwaits for (you|your code|your signature)\b/, is('move')],
  [/\b(long|short) closed\b/, any(is('line'), is('deal'), (d) => !d.k && !!d.market)],
  [/^Dollars came in\b/, any(is('line', { id: 'l3' }), is('move'))],
  [/^More dollars came in\b/, any(is('line', { id: 'l7' }), is('move'))],
  [/^Free in trading\b/, is('shift', { from: 'trading', to: 'wallet' })],
  [/^(\d+ s )?Your wallet to spending\b|^(Move )?[Tt]o spending$/, is('shift', { from: 'wallet', to: 'spending' })],
  [/^(free \d+ s )?Spending to your wallet\b/, is('shift', { from: 'spending', to: 'wallet' })],
  [/^(Trading( [$+]|$)|In trading\b|Kept back\b)/, is('place', { where: 'trading' })],
  [/^(Your|In your) wallet\b/, is('place', { where: 'wallet' })],
  [/^Spending\b/, is('place', { where: 'spending' })],
  [/^(Trade history|The whole trade)\b/, any(is('deal'), (d) => d['room'] === 'deal')],
  [/^(See every market|Moving most)\b/, is('markets')],
  [/^Share$/, is('share')],
  [/^[A-Z] The [A-Z]+ /, any(is('coin'), is('deal'), is('order'), is('exit'), is('swap', { way: 'buy' }))],
  [/^Price alert\b/, is('alert')],
  [/^Close this page$/, (d) => d === ('shut' as never)],
  [/\b(long|short) ([\d.,]+ −|no stop loss)|\byou own, stop loss\b/, is('exit', { what: 'stop' })],
  [/\b(long|short) ([\d.,]+ \+|no take profit)/, is('exit', { what: 'target' })],
  [/^(Buy|Sell) [\d.,]+ [\d.,]+ /, is('order')],
  [/\bPlay back\b/, (d) => d['room'] === 'desk'],
  [/^Try long\b/, (d) => (d['intent'] as { action?: string } | undefined)?.action === 'Try trade'],
  [/^Use my own trades\b/, (d) => d['room'] === 'home'],
  [/^No file here\b/, is('paper')],
  [/^Apply now$/, (d) => d.draft?.do === 'leverage'],
  [/^Open it$/, is('coin')],
  [/^Open Activity\b/, any(is('activity'), (d) => d['room'] === 'activity')],
  [/^Open Money\b/, (d) => d['room'] === 'money'],
  [/^Open Markets\b/, any(is('markets'), (d) => d['room'] === 'markets')],
  [/^Show the .* trade$|^([A-Z] )?Something small\b/, is('line')],
  [/^Set [\d.,]+ again$/, (d) => d.draft?.do === 'protect'],
  [/^Set a stop for\b/, is('exit', { what: 'stop' })],
  [/^Nothing (else )?needs you now\b/, is('next')],
  [/^Make it smaller$/, (d) => d.draft?.do === 'close'],
  [/^(Move \S+ (out|to your wallet)|Still move)$/, (d) => d.draft?.do === 'move'],
  [/^(\S+ )?to your wallet\b/i, is('move')],
  [/^To an address$/, is('people')],
  [/^Pay$/, is('pay', { way: 'pay' })],
  [/^Ask$/, is('pay', { way: 'ask' })],
  [/^Split$/, is('pay', { way: 'split' })],
  [/^Go on Enter$/, is('send')],
  [/^Alert [\d.,]+$/, is('alert')],
  [/^(View|A (quiet|large) account)$/, (d) => d['room'] === 'desk'],
  [/^Behind your (orders|trades)\b/, is('place', { where: 'trading' })],
  [/^Can leave now\b/, is('shift', { from: 'trading', to: 'wallet' })],
  [/^Dollars\b/, is('worth')],
  [/^((AD )?Account|Frozen)\b/, (d) => d['room'] === 'account'],
  [/^(Leave|View only)\b/, (d) => d['room'] === 'desk'],
  [/^What if I’d done it differently\b/, (d) => d['room'] === 'replay'],
  [/^(Wait for a price$|Day limit\b|Done until\b)/, (d) => d['popup'] === 'search'],
  [/^Closed [+−]/, (d) => d['room'] === 'desk'],
  // The page before this one, not the first of them all.
  [/^(Back|← )/, (d) => d['back'] === undefined || d['back'] === 1],
];
/** Pages about everything: words that name one coin never lead there. */
const WIDE = ['markets', 'activity', 'money', 'worth', 'people', 'next', 'home', 'account', 'keys', 'search'];
/** What the window says over itself that such words open on the desk. */
const WINDOWS: [RegExp, RegExp][] = [
  [/^What can hurt me\b/, /^What can hurt me/],
  [/^Desk settings\b/, /^Desk settings/],
  [/^Manage watchlists\b/, /^Watchlists/],
  [/^(Change keys|Trading keys|\? Desk keys)\b/, /^Shortcuts/],
  [/\b(Account details|Trading account)\b/, /account\b/],
  [/^(Ctrl K |⌘K )?(Search|Find a market)\b/, /^(Search|Esc)\b|\bSearch$/],
  [/^(Trade picture|Picture)\b/, /^Trade picture/],
  [/\breview closing\b/, /^Review · Close/],
  [/^Cancel those$/, /^Review · Cancel/],
  [/^↑ ↓ Markets$/, /^Markets/],
];
/** What a word sends to the account's own lists and alerts. */
const SENDS: [RegExp, RegExp][] = [
  [/^Rename\b/, /^change .*"name"/],
  [/^New list\b/, /^make /],
  [/^(Confirm removal|Remove list|Delete list)\b/, /^drop /],
  [/^(Add to|Put on|Follow|Watch)\b/, /^change .*"add"/],
  // Whatever goes is the one that was named, and the others stay.
  [/^(× )?Remove Rent$/, /^bills Phone bill$/],
  [/^(× )?Remove Phone bill$/, /^bills Rent$/],
  // What a move asks for gets that answer, and no other.
  [/^Confirm the code|^Confirm$/, /^reply m3 .*"code"/],
  [/^Go on Enter$/, /^reply m4 "go on"/],
  [/^Sign it\b/, /^reply m5 .*"signature"/],
  [/^Call it back\b/, /^reply m1 "stop"/],
  [/^(Take off|Unfollow|Stop watching|Remove .* from)\b/, /^change .*"remove"/],
];
/** Which way money is about to go after a word that fills in the form beside it. */
const STANDS: [RegExp, [RegExp, RegExp]][] = [
  [/^Take back$/, [/spending/i, /wallet/i]],
  [/from your wallet to spending$/, [/wallet/i, /spending/i]],
];
/** A held button says so itself, “Last” puts in the last price, which can stand there already, and a button that tells what was done has done it. */
const QUIET = /^(Copied|Paste$|Hold |Alert set( Enter)?$|Press a key|Last$)/;
/** What the chart draws can’t be seen here: its zoom, its lines, and the colours and studies they are drawn with. A box's own menu changes how the boxes stand, and its market is not the desk's. On the
 * whole desk what is in a box is left out: each box is a screen of its own. */
const DRAWN = '.swatches,.studies,.plot,[aria-label^="Zoom"],[aria-label$=" charts"],.boxMenu,.addGrid,.pick,.summit .boxHost';
/** The words without what they are about, and where they led on each screen. */
const LEDS = new Map<string, Map<string, string>>();
const plainly = (says: string): string =>
  says
    .replace(/\b(U Dollars|[A-Z] )?(BTC|ETH|SOL|DOGE|USDC|Bitcoin|Ether|Solana|Dogecoin|Grace|Alan|Q\d+|Quant \d+)\b/g, '…')
    .replace(/[-+−$]?\d[\d.,%×]*/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
const kindOf = (d: Dest): string => {
  const flat = { ...d, ...d.draft } as Record<string, unknown>;
  return ['k', 'room', 'popup', 'do', 'way', 'side', 'what', 'where', 'from', 'to', 'share', 'part']
    .map((k) => (typeof flat[k] === 'string' && !flat[k].startsWith('0x') ? `${k}:${flat[k]}` : flat[k] ? k : ''))
    .filter(Boolean)
    .join(' ');
};
const chosenOf = (b: Element): string | null =>
  b.getAttribute('aria-selected') ?? b.getAttribute('aria-checked') ?? b.getAttribute('aria-pressed');
const typed = (): string => (found(box, 'input,textarea,select') as HTMLInputElement[]).map((i) => i.value).join('|');
/** Whether anything on the screen became something else through it. What stands in a field stands in its attribute too. */
async function changes(act: () => Promise<unknown>): Promise<boolean> {
  look();
  moved = false;
  await act();
  look();
  return moved;
}
const settle = async (): Promise<void> => {
  await act(async () => void vi.advanceTimersByTime(400));
  // What the app fetches takes its turn. A slow machine may need long for it, so it is waited for until it is here, not for a number of turns.
  for (let i = 0; i < 20 && /Opening…/.test(box.textContent!); i++) await act(async () => vi.dynamicImportSettled());
};
const show = async (el: JSX.Element): Promise<void> => {
  await act(async () => root.render(el));
  await settle();
};
/** What a mouse chose as it went down, one of each kind, and the screen it stood on. */
const EARLY = new Map<string, [string, string]>();
let onto = '';
/** What opened somewhere else than at its button, or opened what lies under it. */
const LOOSE = new Set<string>();
async function press(b: HTMLElement): Promise<boolean> {
  look();
  moved = false;
  const before = opened.length;
  // Some choices are made as the finger goes down. The keyboard comes along, except where the app keeps it.
  let takes = true;
  act(() => void (takes = b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))));
  look();
  const down = moved || opened.length > before;
  const says = wordsOf(b);
  if (down && chosenOf(b) !== 'true') EARLY.set(`${product}|${b.parentElement?.className}|${b.className}`, [onto, says]);
  if (takes) act(() => b.focus());
  // One that is drawn anew when the keyboard comes is pressed where it stands now.
  if (!b.isConnected) b = here('button').find((x) => wordsOf(x) === says) ?? b;
  if (!b.isConnected) return true;
  const did = await changes(() =>
    act(async () => {
      b.click();
      const id = b.getAttribute('popovertarget');
      if (id) (document.getElementById(id) as HTMLElement & { togglePopover(): void }).togglePopover();
    }),
  );
  const small = document.getElementById(b.getAttribute('popovertarget') ?? '');
  if (small?.hasAttribute('data-open-popover') && !small.style.top) LOOSE.add(says);
  // It lies on something that opens a page, and that page isn’t what was asked for.
  if (/^Copy (address|the link)$/.test(says) && opened.length > before) LOOSE.add(says);
  return did || down;
}
const key = (el: Element | Window, k: string, more: KeyboardEventInit = {}): Promise<boolean> =>
  act(async () =>
    el.dispatchEvent(
      Object.assign(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }), { getModifierState: () => false }),
    ),
  );

const modal = (): Element | undefined =>
  tagged(document.body)
    .get('dialog')
    ?.findLast((x) => x.hasAttribute('open'));
/** Everything that can be pressed now. The same words twice are two buttons. */
const pressable = seenAt(new Map<'', [number, Map<string, HTMLElement>]>(), (): Map<string, HTMLElement> => {
  const met = new Map<string, number>(),
    all = new Map<string, HTMLElement>();
  // Under an open window nobody can press.
  const where = modal() ?? box;
  for (const b of [
    ...(tagged(where).get('button') ?? []),
    ...tagged(where)
      .get('*')!
      .filter((x) => x.localName !== 'button' && x.getAttribute('role') === 'button'),
  ]) {
    if (isAway(b) || isDrawn(b)) continue;
    const words = nameOfButton(b),
      off = (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true';
    (off ? slept : awake).add(`${product} ${kindOfRow(words)}`);
    if (off) continue;
    const n = met.get(words) ?? 0;
    met.set(words, n + 1);
    all.set(`${words}|${n}`, b);
  }
  return all;
});
const nameOfButton = (b: Element): string => `${b.className}|${b.textContent}|${b.getAttribute('aria-label') ?? ''}`;
/** What was ever seen waiting, and what was ever seen awake, on any screen in any state. */
let product = '';
const slept = new Set<string>(),
  awake = new Set<string>();
const LIVE = 'button:not([disabled],[aria-disabled=true]),[role=button]';
/** Kept but not shown, or under something that lies over it: nobody can press there. */
const isAway = seenAt(
  new WeakMap<Element, [number, boolean]>(),
  (b: Element): boolean =>
    b.hasAttribute('inert') ||
    b.hasAttribute('data-shut') ||
    b.hasAttribute('hidden') ||
    !!b.getAttribute('style')?.includes('display: none') ||
    (!!b.parentElement && isAway(b.parentElement)),
);
/** What a button lies in never changes, so it is asked once. */
const drawn = new WeakMap<Element, boolean>();
const isDrawn = (b: Element): boolean => {
  if (!drawn.has(b)) drawn.set(b, !!b.closest(DRAWN) && !b.closest('.after'));
  return drawn.get(b)!;
};
/** The words somebody sees: what is kept behind them isn't there. */
function inSight(): string {
  const out: string[] = [],
    walk = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) =>
      n.nodeType === 1 && ((n as Element).hasAttribute('hidden') || (n as Element).getAttribute('style')?.includes('display: none'))
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
    );
  while (walk.nextNode()) if (walk.currentNode.nodeType === 3) out.push(walk.currentNode.textContent!);
  return out.join('');
}
const rowKinds = new Map<string, string>();
/** The same button of another line or another day, by its name for `pressable`. */
const DATE = /\b(\w+day|Today|(Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sep|Oct|Nov|Dec)[a-z]*)\b/g;
const kindOfRow = (k: string): string => rowKinds.get(k) ?? rowKinds.set(k, plainly(k.replace(/\|\d+$/, '').replace(DATE, ''))).get(k)!;
/** What waits for something else than a word or an amount. */
const ASLEEP = /^(Later weeks|Choose who gets it|(It|Your stop loss) stands here|Stop loss already set here|U Dollars|Hold to |–$)/;
/** Of an account that is frozen or only looked at nothing can be changed. */
const LOOKED = /somebody else$|borrowed|frozen/;
/** What was pressed on each screen. */
const pressed = new Map<string, Set<string>>();
/** The same screen in another state, as the bare column of a page is: what it has in common with the first was pressed there, and only what is new here is pressed. */
const AS: Record<string, string> = {
  'mac home with coins to buy': 'mac home',
  'phone home with coins to buy': 'phone home',
  'mac money without moves': 'mac money',
  'phone money without moves': 'phone money',
  'mac money place trading': 'mac money',
  'mac activity of a beginner': 'mac activity',
  ...Object.fromEntries(
    ['mac home', 'phone home', 'mac money', 'phone money', 'phone activity'].map((x) => [`${x} of a large account`, x]),
  ),
  'mac look at a sale': 'mac coin SOL',
  'mac trade as a link': 'mac coin ETH',
  'mac order without an answer': 'mac coin ETH',
  'desk after a trade': 'desk',
  'desk ticket in danger': 'desk ticket',
  'desk first trade beside its ticket': 'desk ticket in danger',
  'phone home in danger': 'phone home',
  'mac money that isn’t safe': 'mac money',
  'phone money that isn’t safe': 'phone money',
  'phone activity to ask': 'phone activity',
  'mac coin ETH in danger': 'mac coin ETH',
  'mac coin SOL in danger': 'mac coin SOL',
  'phone coin ETH in danger': 'phone coin ETH',
  'phone coin SOL in danger': 'phone coin SOL',
  'desk window of the risks in danger': 'desk window of the risks',
  'desk in danger': 'desk positions',
  'desk of somebody else': 'desk',
  'desk of a borrowed account': 'desk of somebody else',
  'desk orders that are ready': 'desk orders',
  'desk of an old receipt': 'desk positions',
  'desk without its stop': 'desk positions',
  'desk after a night': 'desk positions',
  ...Object.fromEntries(
    ['mac', 'phone'].flatMap((x) => [
      [`${x} sale of what lies in two places`, `${x} sale out of the wallet`],
      [`${x} money after a win`, `${x} money that isn’t safe`],
    ]),
  ),
  'phone home at rest': 'phone home',
  'phone money by name': 'phone money',
  'phone activity that goes on': 'phone activity',
  'mac activity that goes on': 'mac activity',
  'desk after a trade that lost': 'desk',
  'desk ticket after money left': 'desk ticket',
  'phone trade after money left': 'phone trade BTC BTC-PERP long',
  'desk account of a visitor who may look': 'desk boxes of a visitor',
  'desk boxes in tabs': 'desk boxes',
  'desk what a lost trade says': 'desk after a trade',
  'desk markets, many': 'desk markets',
  'mac money that can’t be read': 'mac money',
  'phone money that can’t be read': 'phone money',
  'desk ticket of one that takes too much': 'desk ticket',
  'desk after a long night': 'desk after a night',
  ...Object.fromEntries(
    ['mac', 'phone'].flatMap((x) => [
      ...['ETH', 'BTC', 'SOL'].map((id) => [`${x} coin ${id} in danger`, `${x} coin ${id}`]),
      [`${x} trade that is open`, `${x} deal BTC-PERP c2`],
      [`${x} shift that takes too much`, `${x} shift trading`],
      [`${x} suremoney that takes too much`, `${x} shift trading`],
    ]),
  ),
  'desk ticket by loss': 'desk ticket',
  'desk stops to try': 'desk first trade beside its ticket',
  'desk first trade without money': 'desk first trade',
  'mac trade that lost': 'mac deal BTC-PERP c2',
  'phone trade that lost': 'phone deal BTC-PERP c2',
  'mac money and what holds it': 'mac money',
  'mac money in trading, none': 'mac money',
  'phone money and what holds it': 'phone money',
  'mac coin ETH after a late answer': 'mac coin ETH',
  'mac trade that hurts': 'mac trade BTC BTC-PERP long',
  'phone trade that hurts': 'phone trade BTC BTC-PERP long',
  'desk ticket that hurts': 'desk ticket',
  'phone home of a guest with an offer': 'phone home of a visitor',
  'phone home of a guest who has done it': 'phone home of a visitor',
  'desk of a frozen account': 'desk',
  'mac money of one who can pay out of two places': 'mac money',
  'mac money whose ways are elsewhere': 'mac money',
  'desk book and trades in one': 'desk book',
  'mac swap that hurts another trade': 'mac swap SOL buy',
  'phone buy that hurts another trade': 'phone buy SOL',
  'mac activity after a trade that lost': 'mac activity',
  'mac add out of two places': 'mac add',
  'mac send out of two places': 'mac people',
  'mac people out of two places': 'mac people',
  'phone sale out of either place': 'phone sell DOGE',
  'phone coin BTC with advice': 'phone coin BTC',
  'mac coin BTC with advice': 'mac coin BTC',
  'desk ticket of a borrowed account': 'desk ticket',
  'desk account and an example': 'desk account',
};
/** How a press that closes calls itself. */
const CLOSES = /\b([Cc]los(e|es|ing)|[Hh]alf|[Ss]ell|[Ss]maller|[Pp]art|[Aa]ll)\b(?!.*\b[Oo]pen (half|all|part)\b)/;
/** Whether a button makes something more or less, by its own word. */
const stepOf = (says: string): number =>
  /^([+] )?(Raise|Higher|Increase|Bigger)\b|\b(more|bigger|higher|later)$/i.test(says)
    ? 1
    : /^([−-] )?(Lower|Decrease|Smaller)\b|\b(fewer|less|smaller|lower|earlier)$/i.test(says)
      ? -1
      : 0;
/** The number that stands beside a button, in a field or in words. */
const nearby = (b: Element): number | null => {
  const at = b.parentElement!,
    field = at.querySelector<HTMLInputElement>('input:not([type=checkbox]),select'),
    n = Number((field ? field.value : (at.textContent ?? '')).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};
/** What opens a window or a menu whose inside is another one in that state: it is pressed there once more. */
const REOPEN: Record<string, RegExp> = {
  'desk of somebody else': /^Trading account\b/,
  'desk of a borrowed account': /^Trading account\b/,
  'desk of a frozen account': /^Trading account\b/,
  'mac money of a large account': /^What it costs/,
  'desk boxes of a visitor': /^(BTC|ETH|SOL|DOGE)\b/,
};
/** A button by its words and the part of the screen it stands in: “Add” of the bills isn’t “Add” of the money. */
const standsIn = (words: string, b: Element): string => `${words} in ${b.parentElement?.className ?? ''}`;
/** Presses everything on the screen, also what comes only through a press, and holds each button to its words. */
/** `anew`: draws the screen as it was at first, for what came through one press and went with the next. */
const TWICE = new Set(['desk first trade beside its ticket', 'phone ten minutes']);
async function pressAll(page: string | null, screen: string, anew?: () => Promise<void>): Promise<string[]> {
  const mine = /\bline (l\d+)$/.exec(screen)?.[1];
  const wrong: string[] = [],
    reopen = REOPEN[screen],
    /** What was pressed in the state this one is another of, with the part of the screen it stood in. */
    knew =
      AS[screen] === 'desk boxes'
        ? new Set([...pressed].flatMap(([k, v]) => (k.startsWith('desk ') ? [...v] : [])))
        : pressed.get(AS[screen] ?? screen.replace(/^columns/, 'mac')),
    known = new Set([...(knew ?? [])].filter((k) => !reopen?.test(k.split('|').slice(1).join(' ').trim()))),
    placed = new Set<string>(knew ?? []),
    done = new Set<string>(),
    /** What came only through a press, by that press. */
    through = new Map<string, string>(),
    again = new Map<string, number>(),
    like = new Map<string, number>();
  /** What chooses or filters can take away what still has to be pressed, and what finishes a form takes away all of it. */
  const turn = (b: HTMLElement): number =>
    b.matches('button.press:not(.quiet),button[type=submit],.cta') || /^Review\b/.test(wordsOf(b)) ? 2 : chosenOf(b) === null ? 0 : 1;
  let last: string | undefined,
    second = false;
  const lost = new Set<string>();
  /** Goes the way again that led to one that went away unpressed. */
  const retrace = async (): Promise<HTMLElement | null | undefined> => {
    const to =
      lost.size < (second ? 5 : /guest/.test(screen) ? 0 : /^desk( after .*)?$/.test(screen) ? 1 : 6)
        ? [...through].find(([x]) => !done.has(x) && !lost.has(x) && (like.get(kindOfRow(x)) ?? 0) < 2)?.[0]
        : undefined;
    if (to === undefined) return undefined;
    lost.add(to);
    const way: string[] = [];
    for (let x = through.get(to); x && !way.includes(x); x = through.get(x)) way.unshift(x);
    const waits_ = [...asleep].map(wordsOf);
    asleep.clear();
    await anew!();
    for (const b of box.querySelectorAll<HTMLButtonElement>('button:disabled,button[aria-disabled=true]'))
      if (waits_.includes(wordsOf(b))) asleep.add(b);
    for (const x of way) {
      await fill();
      const b = pressable('').get(x);
      if (!b) return null;
      await press(b);
      await act(async () => void vi.advanceTimersByTime(100));
    }
    opened.length = calls.length = 0;
    await fill();
    const b = pressable('').get(to);
    if (!b) return null;
    done.add((last = to));
    return b;
  };
  const next = async (): Promise<HTMLElement | undefined> => {
    for (let i = 0; i < 40; i++) {
      const now = pressable('');
      for (const [k, b] of now) if (!done.has(k) && known.has(standsIn(k, b))) done.add(k);
      for (const k of now.keys()) if (last && !done.has(k) && !through.has(k)) through.set(k, last);
      // A long list is one list in the code: its first two lines say it for all.
      // What chooses or filters comes last: it can take away what still has to be pressed.
      const left = [...now].filter(([x]) => !done.has(x));
      const k = left
        .sort((x, y) => turn(x[1]) - turn(y[1]))
        .find(([x]) => {
          const n = (like.get(kindOfRow(x)) ?? 0) + 1;
          if (n > 2) done.add(x);
          return n <= 2;
        })?.[0];
      if (k !== undefined) {
        // What stands there from the start came through nothing.
        if (!last) for (const x of now.keys()) through.set(x, '');
        done.add((last = k));
        like.set(kindOfRow(k), (like.get(kindOfRow(k)) ?? 0) + 1);
        return now.get(k);
      }
      if (modal() || box.querySelector('[inert],[data-shut]')) await escape();
      else {
        // One press in a window can close it with the others unpressed: it is opened once more.
        const by = [...through].find(([x, y]) => y && !done.has(x) && now.has(y) && (again.get(y) ?? 0) < 6)?.[1];
        if (!by) {
          const b = await retrace();
          if (b === null) continue;
          return b;
        }
        again.set(by, (again.get(by) ?? 0) + 1);
        done.delete(by);
      }
    }
    return undefined;
  };
  /** What waits for something, until it was awake once. */
  const asleep = new Set(
    [...box.querySelectorAll<HTMLButtonElement>('button:disabled,button[aria-disabled=true]')].filter(
      (b) => !isAway(b) && !ASLEEP.test(wordsOf(b)) && !LOOKED.test(screen),
    ),
  );
  const wakes = (): HTMLElement[] => {
    const up = [...asleep].filter((b) => !(b.disabled || b.getAttribute('aria-disabled') === 'true'));
    for (const b of up) {
      asleep.delete(b);
      awake.add(`${product} ${kindOfRow(nameOfButton(b))}`);
    }
    return up;
  };
  /** What woke up only now is pressed too. */
  const woken = async (): Promise<void> => {
    for (const b of wakes()) {
      if (!b.isConnected) continue;
      const says = wordsOf(b);
      opened.length = calls.length = 0;
      if (!(await press(b)) && !opened.length && !calls.length) wrong.push(`“${says}” does nothing`);
    }
  };
  // With something in every empty field, also the buttons that wait for it can be pressed.
  const texts = (): HTMLInputElement[] => (here('input') as HTMLInputElement[]).filter((f) => f.type === 'text');
  const fill = async (): Promise<void> => {
    for (const f of texts())
      if (
        !f.value &&
        !f.closest('[role=combobox],[role=search]') &&
        f.getAttribute('role') !== 'combobox' &&
        !/search|filter|find|any other/i.test(`${f.getAttribute('aria-label')} ${f.placeholder}`)
      )
        await typeIn(f, isAddress(f) ? ADDRESS : '50');
    wakes();
  };
  const count = (): [number, number, number] => [
    texts().length,
    here('[role=slider][tabindex="0"]').length,
    here('select').length + here('input[type=checkbox]').length,
  ];
  let had = count(),
    entered = false;
  const walk = async (): Promise<void> => {
    for (let b = (await fill(), await next()); b && done.size < 300; await fill(), b = await next()) {
      placed.add(standsIn(last!, b));
      const says = wordsOf(b),
        chosen = chosenOf(b),
        want = named(b, page);
      opened.length = calls.length = 0;
      const inside = !!modal()?.contains(b),
        stood = location.href,
        beside = stepOf(says) ? [nearby(b)].filter((x) => x !== null) : null;
      // A button that shows Enter is what Enter in its field does.
      let led = '';
      if (!entered && /^Review\b.*\bEnter$/.test(says)) {
        entered = true;
        let near: Element | null = b;
        while (near && !texts().some((f) => near!.contains(f))) near = near.parentElement;
        const f = texts().find((x) => near?.contains(x));
        if (f) {
          const did = await changes(async () => {
            if ((await key(f, 'Enter')) && f.form) await act(async () => f.form!.requestSubmit());
          });
          led = JSON.stringify(opened);
          if (!opened.length && !did) wrong.push(`Enter in the field of “${says}” does nothing`);
          for (const other of texts().filter((x) => x !== f && near?.contains(x)))
            if (b.isConnected && wordsOf(b) === says) {
              opened.length = calls.length = 0;
              await key(other, 'Enter');
              if (opened.length && JSON.stringify(opened) !== led)
                wrong.push(
                  `Enter in “${other.getAttribute('aria-label') ?? wordsOf(other.closest('label') ?? other)}” opens ${JSON.stringify(opened)}, and “${says}” ${led}`,
                );
            }
          opened.length = calls.length = 0;
          if (!b.isConnected || wordsOf(b) !== says) {
            done.delete(last!);
            continue;
          }
        }
      }
      // One that leads to the field finds the keyboard elsewhere.
      if (says.startsWith('Use my own trades')) act(() => (document.activeElement as HTMLElement).blur());
      // A price out of the book that stands in its field already is the chosen one.
      const price = b.getAttribute('data-price'),
        taken = price !== null && texts().some((f) => f.value !== '' && Number(f.value) === Number(price));
      // A press that puts the keyboard somewhere did something too.
      const from = document.activeElement as HTMLElement,
        went = (): boolean =>
          ![b, from, document.body, null].includes(document.activeElement as HTMLElement) && wordsOf(document.activeElement!) !== says,
        goesOn = (ms: number) => changes(() => act(async () => void vi.advanceTimersByTime(ms))),
        // What changes by itself as time goes says nothing about the press.
        later = async (ms: number) => (await goesOn(ms)) && !(await goesOn(ms)),
        changed = (await press(b)) || (await later(100)) || went() || (says.includes(' Change stop at ') && (await goesOn(400), went()));
      // Right after its own press: what the laws below press next may lead on, as a figure does to its list.
      const took = chosenOf(b);
      if (
        /^\S+ Change stop at /.test(says) &&
        !/price\b/i.test(
          document.activeElement?.closest('[data-label]')?.getAttribute('data-label') ??
            document.activeElement?.getAttribute('aria-label') ??
            '',
        )
      )
        wrong.push(`“${says}” leaves the keyboard elsewhere`);
      // What comes only through a press is held to the laws of a page as well.
      if (!opened.length && !calls.length) {
        const has = count();
        if (has[0] > had[0]) wrong.push(...(await saysDone()), ...(await fields()));
        if (has[1] > had[1]) wrong.push(...(await arrows()));
        if (has[2] > had[2]) wrong.push(...(await sets()));
        opened.length = calls.length = 0;
        had = has;
      }
      // What it opens in its own place is of the coin it names.
      if (!opened.length && !calls.length && want['coin'])
        for (const x of box.getElementsByClassName('on')) {
          const coin = x.localName !== 'button' || isAway(x) ? undefined : named(x, null)['coin'];
          if (coin && !coin.some((c) => want['coin']!.includes(c))) wrong.push(`“${says}” opens “${wordsOf(x).slice(0, 60)}” in its place`);
        }
      // What offers a smaller size writes one, and what brings something back says what went.
      // One that only turns to another address leads there.
      if (location.href !== stood) {
        opened.push({ at: new URLSearchParams(location.search).get('recorded') });
        history.replaceState(null, '', stood);
      }
      // What makes it more doesn’t make it less.
      const step = stepOf(says);
      if (step && beside && b.isConnected) {
        const now = nearby(b);
        if (now !== null && now !== beside[0] && Math.sign(now - beside[0]!) !== step)
          wrong.push(`“${says}” makes ${beside[0]} into ${now}`);
      }
      // A finger that stays on Enter has pressed once.
      if (/^Review\b.*\bEnter$/.test(says) && b.isConnected && (await key(b, 'Enter', { repeat: true })))
        wrong.push(`a held Enter presses “${says}” again`);
      if (/^Cut\b/.test(says)) {
        const sizes = opened.length ? opened.map((d) => sizeOf((d as { draft: Draft }).draft)) : texts().map((f) => f.value);
        if (!sizes.some((n) => Number(n) > 0 && Number(n) < 13) && (sizes.length || here('button').some((x) => /^Cut\b/.test(wordsOf(x)))))
          wrong.push(`“${says}” makes it ${sizes.join(', ')}`);
      }
      const gone = /^(?:× )?Remove (.+)$/.exec(b.getAttribute('aria-label') ?? '')?.[1],
        back = gone && here('button').find((x) => wordsOf(x).startsWith('Bring back'));
      if (back && !wordsOf(back).includes(gone)) wrong.push(`“${says}” offers “${wordsOf(back)}”`);
      if (led.length > 2 && JSON.stringify(opened) !== led) wrong.push(`Enter does ${led} and “${says}” ${JSON.stringify(opened)}`);
      for (const d of opened as Dest[]) {
        // A window that goes away for the next one leads nowhere.
        if (!d || d['popup'] === null) continue;
        // A price that is taken over is the one that stands there, near the market's or what was typed.
        if (
          d.price &&
          (![Number(priceOf(d.market!)), 50].some((near) => Math.abs(Number(d.price) / near - 1) < 0.3) ||
            !says.replace(/,/g, '').includes(String(d.price).replace(/\.?0+$/, '')))
        )
          wrong.push(`“${says}” takes ${String(d.price)}`);
        if (d['room'] === 'desk' && !d.market && !d['part'] && want['coin'] && !page)
          wrong.push(`“${says}” goes to the desk without its market`);
        // Only the desk and a coin have a market: any other room was given it by mistake.
        if (d['room'] && d.market && !['desk', 'coin', 'deal'].includes(d['room'] as string))
          wrong.push(`“${says}” takes ${d.market} to ${String(d['room'])}`);
        // What closes says so, and never that it opens.
        if (d.draft?.do === 'close' && (!CLOSES.test(says) || /\bOpen (half|all)\b/i.test(says)) && !/^(Review|Confirm)\b/.test(says))
          wrong.push(`“${says}” closes ${d.draft.market}`);
        for (const [kind, id] of about(d))
          if (want[kind] && !want[kind].includes(id))
            wrong.push(`“${says}” names ${want[kind]!.join(', ')} and opens ${JSON.stringify(d)}`);
        // A trade that is over is one of theirs, and of the coin it stands with.
        if ((d.k === 'deal' && d.id && !DEALS.has(d.id)) || (d.k === 'move' && !/^[mx]\d+$/.test(d.id!)))
          wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
        if (mine && (d.k === 'deal' || d.k === 'move') && d.id !== OF_LINE[mine])
          wrong.push(`“${says}” of ${mine} opens ${JSON.stringify(d)}`);
        // Whoever isn’t known yet is who was typed.
        if (d.k === 'send' && d.to && !THINGS.some(([, id]) => id === d.to) && !typed().split('|').includes(d.to))
          wrong.push(`“${says}” sends to ${d.to}`);
        // A page about a coin's trade is about the coin of that market.
        if (d.market && d.id && ['exit', 'trade', 'margin', 'alert'].includes(d.k ?? '') && d.market.split('-')[0] !== d.id)
          wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
        if (['send', 'withdraw'].includes(d['part'] as string) && d['room'] && d['room'] !== 'money')
          wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
        // The desk's first trade leads to the room of money, and nowhere else.
        const mean = (
          screen === 'desk first trade without money' ? [[/^Add money$/, (d: Dest) => d['room'] === 'money'] as const] : MEANS
        ).find(([w]) => w.test(says));
        // The list one buys from leads to buying, and the one to look at to the coin.
        if (
          screen.startsWith('phone markets') &&
          firstCoin(says) &&
          (d.k === 'swap') !== screen.endsWith('true') &&
          ['coin', 'swap'].includes(d.k!)
        )
          wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
        if (mean && !mean[1](d)) wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
        const coin = thingsIn(says)['coin'];
        if (coin?.length === 1 && !about(d).length && [d.k, d['room'], d['popup']].some((x) => WIDE.includes(x as string)))
          wrong.push(`“${says}” names ${coin[0]!} and opens ${JSON.stringify(d)}`);
      }
      if ((opened.length === 1 && opened[0] instanceof Object) || calls.length === 1) {
        const w = plainly(says),
          d = opened.length ? kindOf(opened[0] as Dest) : calls[0]!.split(' ')[0]!;
        if (w.length > 1 && d && !/recorded|ten minutes|receipt|without money|too much|somebody else|can look/.test(screen))
          (LEDS.get(w) ?? LEDS.set(w, new Map()).get(w)!).set(screen, d);
      }
      const over = WINDOWS.find(([w]) => w.test(says));
      if (over && !opened.length && !calls.length && modal() && !modal()!.contains(b) && !over[1].test(wordsOf(modal()!)))
        wrong.push(`“${says}” opens “${wordsOf(modal()!).slice(0, 60)}”`);
      if (/^(Esc )?Open\b/.test(says) && inside && !modal() && !opened.length && !calls.length) wrong.push(`“${says}” closes the window`);
      if (says.endsWith('couldn’t be read') && b.getAttribute('aria-expanded') === 'true') {
        await key(b, 'Escape');
        if (b.getAttribute('aria-expanded') === 'true') wrong.push(`Escape keeps “${says}” open`);
      }
      const ends = STANDS.find(([w]) => w.test(says))?.[1],
        stand = here('[aria-label=From],[aria-label=To]').map((x) =>
          wordsOf([...x.querySelectorAll('[aria-checked=true],[aria-pressed=true]')][0] ?? x),
        );
      if (ends && stand.length > 1 && ends.some((e, i) => !e.test(stand[i]!))) wrong.push(`“${says}” moves it from ${stand.join(' to ')}`);
      const send = SENDS.find(([w]) => w.test(says));
      if (send && opened.length && !calls.length && !says.startsWith('Go on')) wrong.push(`“${says}” only opens ${JSON.stringify(opened)}`);
      if (send) for (const c of calls) if (!send[1].test(c)) wrong.push(`“${says}” does “${c}”`);
      // One-click trading asks first, and only the yes turns it on.
      const once = here('.p-switch')[0],
        asks = b === once && here('button').some((x) => wordsOf(x) === 'Turn it on');
      if (says === 'Turn it on' && (!once || chosenOf(once) !== 'true')) wrong.push(`“${says}” leaves it off`);
      // One that can be chosen is chosen after its press.
      if (
        !asks &&
        chosen === 'false' &&
        !opened.length &&
        !calls.length &&
        b.isConnected &&
        !isAway(b) &&
        took === 'false' &&
        wordsOf(b) === says &&
        !QUIET.test(says)
      )
        wrong.push(`“${says}” was pressed and isn’t chosen, with “${typed()}” in the fields`);
      // A plus never says that it takes away, nor a minus that it adds.
      const sign = b.textContent;
      if (
        (sign === '+' && /\b(Lower|Less|Fewer|Smaller|Down)\b/i.test(says)) ||
        (/^[−–-]$/.test(sign) && /\b(Raise|More|Higher|Bigger|Up)\b/i.test(says))
      )
        wrong.push(`“${says}” stands on “${sign}”`);
      if (
        chosen === 'true' &&
        /^(Stop|Unfollow)\b/.test(says) &&
        !opened.length &&
        !calls.length &&
        b.isConnected &&
        chosenOf(b) === 'true' &&
        wordsOf(b) === says
      )
        wrong.push(`“${says}” leaves it on`);
      if (!opened.length && !calls.length && !changed && chosen !== 'true' && !taken && !QUIET.test(says))
        wrong.push(`“${says}” does nothing`);
    }
  };
  await walk();
  pressed.set(screen, placed);
  // Another amount, or a price a little above or below the one of now, and it is awake.
  const near = Number(priceOf(page ?? 'ETH'));
  for (const v of asleep.size ? ['1', near * 1.05, near * 0.95, '123456'] : [])
    for (const f of asleep.size ? texts() : []) {
      const was = f.value;
      await typeIn(f, String(v));
      await woken();
      if (f.isConnected) await typeIn(f, was);
    }
  for (const one of asleep.size ? (here('select') as HTMLSelectElement[]) : [])
    for (const o of [...one.options].map((x) => x.value).reverse()) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(one, o);
        one.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await woken();
    }
  for (const lever of asleep.size ? here('[role=slider]') : []) {
    await key(lever, 'ArrowRight');
    await woken();
  }
  // One that takes too much is held to be sent, by another button in its place.
  if (!/too much/.test(screen)) for (const b of asleep) wrong.push(`“${wordsOf(b)}” stays dead, whatever is typed`);
  if (anew && TWICE.has(screen)) {
    second = true;
    asleep.clear();
    await walk();
    pressed.set(screen, placed);
  }
  return wrong;
}
/** What the screen shows: its words, and which buttons take a press. */
const shown = (): string[] => [
  box.textContent!,
  ...found(box, 'button,[role=button]').map((b) => `${wordsOf(b)}${b.matches(LIVE) ? '' : ' (waits)'} ${chosenOf(b) ?? ''}`),
];

/** The browser's own search, asked a hundred thousand times here: words for a tag, a class and attributes are read directly, all others by the browser's way. */
const PLAIN = /^([a-z]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:=(?:[\w-]+|"[^"]*"))?\])*)$/;
const asked = new Map<string, { tag: string; is: (x: Element) => boolean } | null>();
/** What one of these words asks for, or null for what only the browser reads. */
const askedOf = (what: string): { tag: string; is: (x: Element) => boolean } | null => {
  if (!asked.has(what)) {
    const parts = what.split(',').map((one) => {
      const [, tag, classes, more] = PLAIN.exec(one) ?? [];
      if (more === undefined) return null;
      const names = classes!.split('.').filter(Boolean),
        has = [...more.matchAll(/\[([\w-]+)(?:="?([^"\]]*)"?)?\]/g)];
      return {
        tag: tag || '*',
        is: (x: Element): boolean =>
          (!tag || x.localName === tag) &&
          names.every((n) => x.classList.contains(n)) &&
          has.every(([, a, v]) => (v === undefined ? x.hasAttribute(a!) : x.getAttribute(a!) === v)),
      };
    });
    asked.set(
      what,
      parts.includes(null) ? null : parts.length === 1 ? parts[0]! : { tag: '*', is: (x) => parts.some((one) => one!.is(x)) },
    );
  }
  return asked.get(what)!;
};
const found = (where: Element | Document, what: string): HTMLElement[] => {
  const one = askedOf(what);
  if (!one) return [...where.querySelectorAll<HTMLElement>(what)];
  return (tagged(where instanceof Element ? where : document.body).get(one.tag) ?? []).filter(one.is);
};
const here = seenAt(new Map<string, [number, HTMLElement[]]>(), (what: string): HTMLElement[] =>
  found(box, what).filter((b) => !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true' && !isAway(b)),
);

/** Escape, and what a browser does with it by itself when nobody takes it: it closes its small window or its dialog. */
async function escape(small?: HTMLElement | null): Promise<void> {
  // A hand needs a moment between two presses.
  await act(async () => void vi.advanceTimersByTime(100));
  if (!(await key(document.activeElement ?? document.body, 'Escape'))) return;
  await act(async () => {
    if (small) return popover(small, false);
    const d = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    if (d?.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
  });
}
/** Every window of the desk shut, or it is said: a law that waits for ever says nothing. */
async function allShut(): Promise<void> {
  for (let n = 0; document.querySelector('dialog[open]'); n++) {
    if (n === 9) throw new Error('Escape leaves a window open');
    await escape();
  }
}
/** They unfold a part of the page itself, over nothing: there Escape belongs to the page. */
const FOLDS = /^(More|At each level)\b/;
/** What a press opens says so, and the same press or Escape closes it, with the focus where it was. */
async function folds(): Promise<string[]> {
  const out: string[] = [],
    kinds = new Map<string, number>();
  for (let i = 0; i < here('button[aria-expanded]').length; i++) {
    const one = (): HTMLElement => here('button[aria-expanded]')[i] ?? document.createElement('b');
    const says = wordsOf(one()),
      open = (): boolean => one().getAttribute('aria-expanded') === 'true';
    if (open()) continue;
    // Many of a kind, such as the rows of a list or the boxes of the desk, are one list in the code.
    const kind = one().className || (says.endsWith(' box') ? 'box' : says);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    if (kinds.get(kind)! > 3) continue;
    await press(one());
    if (!open()) {
      if (!opened.length && !box.querySelector('[inert],[data-shut]')) out.push(`“${says}” doesn’t open`);
      continue;
    }
    await press(one());
    if (open()) out.push(`a second press on “${says}” keeps it open`);
    else await press(one());
    const small = document.getElementById(one().getAttribute('popovertarget') ?? '');
    await escape(small);
    if (open() && FOLDS.test(says)) await press(one());
    // An answer in the search stays, and Escape leads back to its line.
    else if (open() && document.activeElement?.closest('.palette')) continue;
    else if (open()) out.push(`Escape keeps “${says}” open`);
    else if (document.activeElement === document.body) out.push(`Escape on “${says}” loses the place of the keyboard`);
  }
  return out;
}

/** What the hand chooses in a row of choices is the one that is chosen, and what stands under it follows. */
async function choices(): Promise<string[]> {
  const CHOICE = '[aria-selected]:not([role=option]),[aria-checked],[aria-pressed]';
  const out: string[] = [],
    rows = (): HTMLElement[][] => {
      const all = new Map<Element, HTMLElement[]>();
      for (const b of here(`button:is(${CHOICE})`)) all.set(b.parentElement!, [...(all.get(b.parentElement!) ?? []), b]);
      return [...all.values()].filter((r) => r.length > 1);
    };
  const many = rows().length;
  for (let i = 0; i < many; i++) {
    const row = rows()[i];
    if (!row) break;
    // The place at one end can’t be the one at the other: they change places.
    if (row[0]!.closest('[aria-label=From],[aria-label=To]')) continue;
    const words = row.map(wordsOf),
      // Several at once, as the columns of a table, are no choice of one.
      one = row.filter((b) => chosenOf(b) === 'true').length === 1 && row.length > 2,
      saw = new Map<number, string>(),
      // A long row is one list in the code: its first ones and its last say it for all.
      order = [...words.keys()].filter((n) => n < 2 || n === words.length - 1).concat(0);
    for (const n of order) {
      const b = rows()[i]?.[n];
      if (!b || wordsOf(b) !== words[n]) break;
      const was = chosenOf(b);
      opened.length = 0;
      await press(b);
      if (opened.length) break;
      const now = rows()[i];
      if (!now?.[n] || wordsOf(now[n]!) !== words[n]) break;
      const on = now.filter((x) => chosenOf(x) === 'true');
      if (one && (on.length !== 1 || on[0] !== now[n])) out.push(`“${words[n]}” was pressed and “${on.map(wordsOf).join(', ')}” is chosen`);
      else if (!one && was !== 'true' && chosenOf(now[n]!) !== 'true' && !opened.length && !calls.length)
        out.push(`“${words[n]}” was pressed and isn’t chosen`);
      if (!one) continue;
      await settle();
      const text = inSight();
      if (saw.has(n) && saw.get(n) !== text) out.push(`“${words[n]}” shows something else the second time`);
      saw.set(n, text);
    }
  }
  return out;
}

/** The arrows walk over the days of a calendar: one on, one back, a week down and up. */
async function calendar(): Promise<string[]> {
  const all = here('[data-day]:not(:disabled)'),
    one = all[Math.min(8, all.length - 1)];
  if (all.length < 15 || !one) return [];
  const on = (): number => Number((document.activeElement as HTMLElement).dataset['day']),
    went: number[] = [];
  act(() => one.focus());
  const from = on();
  for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await key(document.activeElement!, k);
    went.push(Math.round((on() - from) / 86_400_000));
  }
  return went.join() === '1,8,7,0' ? [] : [`the arrows lead from a day to ${went.join()}`];
}
/** What a press chose, a second one lets go where nothing had to be chosen; and what puts all back puts back all. */
async function again(): Promise<string[]> {
  const out: string[] = [],
    kinds = new Map<string, number>(),
    free = here('button[aria-pressed]').filter((b) => {
      if ([...b.parentElement!.children].some((x) => x.getAttribute('aria-pressed') === 'true')) return false;
      // Many of a kind, such as the days of a month, are told by the place they stand in.
      const k = b.className || (/day/.test(b.parentElement!.className) && b.parentElement!.className) || plainly(wordsOf(b));
      kinds.set(k, (kinds.get(k) ?? 0) + 1);
      return kinds.get(k)! < 3;
    }),
    reset = [...box.querySelectorAll<HTMLButtonElement>('button:disabled')].find((b) => /^Reset\b/.test(wordsOf(b))),
    was = shown().join();
  for (const one of free.slice(0, 10)) {
    if (!one.isConnected) continue;
    const says = wordsOf(one),
      // Its words can change with it.
      it = (): HTMLElement | undefined => (one.isConnected ? one : here('button[aria-pressed]').find((b) => wordsOf(b) === says));
    opened.length = 0;
    const field = typed();
    await press(it()!);
    // One that writes an amount in the field is no choice.
    if (opened.length || typed() !== field || /^(All|Max)$/.test(says) || it()?.getAttribute('aria-pressed') !== 'true') continue;
    met.again++;
    if (reset?.isConnected) {
      await press(reset);
      if (shown().join() !== was) out.push(`“${wordsOf(reset)}” after “${says}” doesn’t bring everything back`);
      await press(it()!);
    }
    {
      await press(it()!);
      if (it()?.getAttribute('aria-pressed') === 'true') out.push(`a second press on “${says}” keeps it chosen`);
    }
  }
  return out;
}
/** What was typed to look for something goes with its “Clear” and with Escape, and everything it hid is back. */
async function clears(): Promise<string[]> {
  const out: string[] = [];
  // Enter in what looks for something takes the first of what it found.
  const first = here('input').find((x) => (x as HTMLInputElement).placeholder.endsWith('or any other')) as HTMLInputElement | undefined;
  if (first) {
    await typeIn(first, 'sol');
    opened.length = 0;
    await key(first, 'Enter');
    if (coinOf((opened[0] ?? {}) as object) !== 'SOL') out.push(`Enter after “sol” opens ${JSON.stringify(opened[0])}`);
    await typeIn(first, '');
  }
  const find = (): HTMLInputElement | undefined =>
    here('input:not([type=checkbox],[type=radio],[type=range])').find((x) =>
      /\b(filter|find)\b/i.test(`${x.getAttribute('aria-label')} ${(x as HTMLInputElement).placeholder}`),
    ) as HTMLInputElement | undefined;
  if (!find()) return out;
  // The place of the keyboard can show in words too.
  act(() => find()!.focus());
  const was = inSight();
  for (const how of ['Clear', 'Escape']) {
    await typeIn(find()!, 'doge');
    await settle();
    if (inSight() === was) continue;
    const b = here('button').find((x) => /^Clear\b/.test(wordsOf(x)));
    if (how === 'Clear' && !b) continue;
    met.clears++;
    if (how === 'Clear') await press(b!);
    else await key(find()!, 'Escape');
    await settle();
    if (find()?.value || inSight() !== was) out.push(`${how} doesn’t bring back what “doge” hid`);
    await typeIn(find()!, '');
    await settle();
  }
  return out;
}
/** What the hand sets in a list, a slide or a switch is what stands there afterwards. */
async function sets(): Promise<string[]> {
  const out: string[] = [],
    put = (f: HTMLInputElement | HTMLSelectElement, v: string): Promise<void> =>
      act(async () => {
        const of = f instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(of.prototype, 'value')!.set!.call(f, v);
        f.dispatchEvent(new Event(f instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      });
  for (const what of ['select', 'input[type=range]'])
    for (let i = 0; i < here(what).length; i++) {
      const it = (): HTMLInputElement => here(what)[i] as HTMLInputElement,
        says = it().getAttribute('aria-label') ?? wordsOf(it().closest('label') ?? it());
      met.sets++;
      const all =
        what === 'select'
          ? [...it().querySelectorAll('option')].filter((o) => !o.disabled).map((o) => o.value)
          : [it().min, it().max].map((v) => String(Number(v)));
      const before = new Set([...pressable('').keys()].flatMap((k) => [k, kindOfRow(k)]));
      // The first one comes last, so that everything stands as before.
      for (const v of [...all.slice(1, 4), all[0]!]) {
        if (!it()) break;
        await put(it(), v);
        await settle();
        const now = pressable('');
        if (it() && it().value !== v) out.push(`“${says}” was set to ${v} and stands on ${it().value}`);
        // What stands there only with this choice does something too, and a time that is asked for can be given.
        for (const f of here('input[type=datetime-local]') as HTMLInputElement[]) {
          await put(f, '2027-01-05T10:00');
          if (f.isConnected && f.value !== '2027-01-05T10:00') out.push(`the time stays ${f.value}`);
        }
        for (const [k, b] of v === all[0] ? [] : now) {
          if (before.has(k) || before.has(kindOfRow(k)) || !b.isConnected || QUIET.test(wordsOf(b)) || /^Save$/.test(wordsOf(b))) continue;
          before.add(k).add(kindOfRow(k));
          opened.length = calls.length = 0;
          if (chosenOf(b) === null && !(await press(b)) && !opened.length && !calls.length) out.push(`“${wordsOf(b)}” does nothing`);
          if (!it()) break;
        }
      }
    }
  // One tick can take another off the form, as “Reduce only” does: each is found by its name, never by its place.
  const ticks = (): Map<string, HTMLInputElement> => {
    const all = new Map<string, HTMLInputElement>();
    for (const f of here('input[type=checkbox]') as HTMLInputElement[]) {
      const says = f.getAttribute('aria-label') ?? wordsOf(f.closest('label') ?? f);
      let name = says;
      for (let n = 2; all.has(name); n++) name = `${says} (${n})`;
      all.set(name, f);
    }
    return all;
  };
  const ticked = new Set<string>();
  for (let says; (says = [...ticks().keys()].find((x) => !ticked.has(x))) !== undefined;) {
    ticked.add(says);
    met.sets++;
    const was = ticks().get(says)!.checked;
    for (const want of [!was, was]) {
      const it = ticks().get(says);
      if (!it) {
        out.push(`“${says}” goes away under the hand`);
        break;
      }
      await act(async () => it.click());
      pressable('');
      const now = ticks().get(says);
      if (now && now.checked !== want) out.push(`“${says}” stays ${want ? 'off' : 'on'}`);
    }
  }
  // Colours are kept for the next visit.
  const back = here('button').find((b) => /^Reset$/.test(wordsOf(b)));
  if (back) await press(back);
  return out;
}
/** On the phone Enter in a field ends the typing, and the letters go away. */
async function ends(): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < here('.sh input:not([type]),.sh input[type=text]').length; i++) {
    const f = here('.sh input:not([type]),.sh input[type=text]')[i] as HTMLInputElement;
    act(() => f.focus());
    met.ends++;
    await key(f, 'Enter');
    if (f.isConnected && document.activeElement === f) out.push(`Enter stays in “${f.getAttribute('aria-label') ?? f.placeholder}”`);
  }
  return out;
}
/** On a picture the hand points at a place, and a press there is about what the picture just named. */
async function points(): Promise<string[]> {
  const out: string[] = [];
  // Beside each other the lines lie anywhere, so the hand looks for one.
  for (let y = 60; y < 880; y += 20) {
    const it = here('.beside')[0];
    if (!it) break;
    const at = { clientX: 1590, clientY: y, pointerType: 'mouse', bubbles: true };
    await act(async () => void it.dispatchEvent(new PointerEvent('pointermove', at)));
    if (!it.classList.contains('held')) continue;
    met.points++;
    if (!(await changes(() => act(async () => void it.dispatchEvent(new MouseEvent('click', at))))) && !opened.length)
      out.push('a press on a line beside the others does nothing');
    y += 200;
  }
  for (const what of ['.td-bars'])
    for (const [x, y] of [
      [20, 300],
      [700, 300],
      [1590, 600],
    ] as const) {
      const it = here(what)[0];
      if (!it) break;
      const at = { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true };
      await act(async () => void it.dispatchEvent(new PointerEvent('pointermove', at)));
      const says = wordsOf(it.parentElement!.querySelector('p')!);
      opened.length = 0;
      await act(async () => void it.dispatchEvent(new MouseEvent('click', at)));
      const to = coinOf((opened[0] ?? {}) as object);
      met.points++;
      if (!to || firstCoin(says) !== to) out.push(`the picture says “${says}” and opens ${JSON.stringify(opened[0])}`);
    }
  return out;
}
/** Where the keyboard’s own Enter says “done”, it is done: the field lets the letters go. */
async function saysDone(): Promise<string[]> {
  const out: string[] = [];
  for (const f of here('input[enterkeyhint=done]') as HTMLInputElement[]) {
    if (!f.isConnected || f.form) continue;
    act(() => f.focus());
    met.ends++;
    await key(f, 'Enter');
    if (f.isConnected && document.activeElement === f) out.push(`Enter isn’t done with “${f.getAttribute('aria-label') ?? f.placeholder}”`);
  }
  return out;
}
/** From another moment one press leads back to now, wherever a screen offers it. */
async function toNow(): Promise<string[]> {
  const line = [...timesOf.values()].at(-1)?.line;
  if (!line) return [];
  await act(async () => line.step(-1, true));
  const b = here('button').find((x) => /^Back to now\b/.test(wordsOf(x)));
  if (b) {
    met.now++;
    await press(b);
  }
  const stays = line.moment.is !== 'now';
  await act(async () => line.now());
  return b && stays ? ['“Back to now” stays in the past'] : [];
}

/** A row that is no button of the browser’s own takes Enter and space like a press, and a held key only once. */
async function keys(): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < here('[role=button]').length; i++) {
    const says = wordsOf(here('[role=button]')[i]!);
    for (const k of ['Enter', ' ']) {
      const b = here('[role=button]')[i];
      if (!b) break;
      met.keys++;
      opened.length = 0;
      await press(b);
      const by = JSON.stringify(opened);
      opened.length = 0;
      const again = here('[role=button]')[i] ?? b;
      await key(again, k);
      if (JSON.stringify(opened) !== by) out.push(`“${says}” with “${k}” opens ${JSON.stringify(opened)} and with a press ${by}`);
      opened.length = 0;
      const went = await changes(() => key(again, k, { repeat: true }));
      if (opened.length || went) out.push(`“${says}” takes a held “${k}” again`);
    }
  }
  return out;
}

/** A field that takes a public address and nothing else, and one for it. */
const ADDRESS = '0x' + '3'.repeat(40);
const isAddress = (f: HTMLInputElement): boolean => /^0x|public address/i.test(f.placeholder);
/** The fields that stood as before after something was typed. */
const deaf = new Set<string>();
const typeIn = async (field: HTMLInputElement, words: string): Promise<void> => {
  const was = field.value;
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (was !== words && field.value === was && field.isConnected && !field.readOnly)
    deaf.add(field.getAttribute('aria-label') ?? field.placeholder);
};

/** Two words that undo each other: after one and the other everything stands as before. The first can be the end of the way, then the other one comes first. */
const PAIRS: [RegExp, RegExp][] = [
  [/^Earlier\b/, /^Later\b/],
  [/^Previous\b/, /^Next\b/],
  [/^Smaller$/, /^Bigger$/],
  [/^Less$/, /^More$/],
];
async function pairs(): Promise<string[]> {
  const out: string[] = [];
  for (const [a, b] of PAIRS) {
    const find = (w: RegExp): HTMLElement | undefined => here('button').find((x) => w.test(wordsOf(x)));
    const start = find(a) ? [a, b] : [b, a];
    if (!find(start[0]!) || ![...box.querySelectorAll('button')].some((x) => start[1]!.test(wordsOf(x)))) continue;
    met.pairs++;
    const seen = [inSight()];
    for (let i = 0; i < 2 && find(start[0]!); i++) {
      await press(find(start[0]!)!);
      await settle();
      if (seen.includes(inSight())) out.push(`“${wordsOf(find(start[0]!) ?? box)}” shows nothing new`);
      seen.push(inSight());
    }
    while (seen.length > 1) {
      seen.pop();
      const undo = find(start[1]!);
      if (!undo) {
        out.push(`nothing leads back from ${String(start[0])}`);
        break;
      }
      await press(undo);
      await settle();
      if (inSight() !== seen.at(-1)) out.push(`“${wordsOf(undo)}” doesn’t lead back to where ${String(start[0])} began`);
    }
  }
  return out;
}

/** What the finger chose on the line through time stays when it lifts: left of now is the past, right of it “if”. */
async function drags(it: () => HTMLElement, line: Through): Promise<string[]> {
  const out: string[] = [],
    name = it().getAttribute('aria-label');
  for (const [x, is] of [
    [200, 'then'],
    [1500, 'if'],
  ] as const) {
    line.now();
    for (const [k, clientX] of [
      ['pointerdown', x + 40],
      ['pointermove', x],
      ['pointerup', x],
    ] as const) {
      await act(
        async () =>
          void it().dispatchEvent(
            new PointerEvent(k, { clientX, clientY: 20, button: 0, pointerType: 'mouse', bubbles: true, cancelable: true }),
          ),
      );
      await settle();
    }
    if (line.moment.is !== is || !line.held) out.push(`a drag on “${name}” to ${x} ends on “${line.moment.is}”`);
  }
  await act(async () => line.now());
  return out;
}
/** Arrows: right and up is more or later, left and down is less or earlier, and the one undoes the other. A row of tabs goes on to the next. */
async function arrows(): Promise<string[]> {
  const out: string[] = [];
  // One that the keyboard can’t reach is only for the hand.
  const all = (): HTMLElement[] => here('[role=slider][tabindex="0"]'),
    line = [...timesOf.values()].at(-1)?.line;
  // The phone’s line is only for the hand.
  const byHand = (): HTMLElement =>
    here('[role=slider]:not([tabindex])').find((x) => /\btime\b/i.test(x.getAttribute('aria-label') ?? ''))!;
  if (line && byHand()) {
    await act(async () => line.reach('week'));
    out.push(...(await drags(byHand, line)));
  }
  // Some stand only in an open part of the page.
  for (const b of here('button[aria-expanded=false]')) if (FOLDS.test(wordsOf(b))) await press(b);
  for (let i = 0; i < all().length; i++) {
    const it = (): HTMLElement => all()[i]!,
      says = (): string => `${it().getAttribute('aria-valuenow')}|${inSight()}`,
      at = (): number => Number(it().getAttribute('aria-valuenow')),
      name = it().getAttribute('aria-label');
    const go = async (k: string): Promise<void> => {
      await act(async () => it().focus());
      await key(it(), k);
      await settle();
      // Home's line says in words where it stands. A screen reader hears the moment that is drawn above it, not the one before (#19446).
      if (it().dataset['row'] !== 'line' || it().dataset['is'] === 'now') return;
      const drawn = document.querySelector('.hero-sum h2')?.textContent,
        heard = it().getAttribute('aria-valuetext');
      if (heard !== drawn) out.push(`after ${k} “${name}” says ${heard} and shows ${drawn}`);
    };
    await go('ArrowLeft');
    const left = says(),
      low = at();
    await go('ArrowRight');
    const mid = says(),
      up = at();
    met.sliders++;
    if (left === mid) out.push(`arrow right on “${name}” does nothing`);
    if (up < low) out.push(`arrow right on “${name}” makes it less`);
    await go('ArrowLeft');
    if (says() !== left) out.push(`arrow left on “${name}” doesn’t undo arrow right`);
    await go('ArrowRight');
    // Up is never less than before, nor down more.
    const mid0 = at();
    await go('ArrowUp');
    const high = at();
    await go('ArrowDown');
    if (high < mid0 || at() > high) out.push(`the arrows up and down on “${name}” go from ${mid0} to ${high} and ${at()}`);
    // What says that Enter shows something shows it, and the space bar does the same.
    if (/\bEnter\b/.test(name ?? '')) {
      const saw: string[] = [];
      for (const k of ['Enter', ' ']) {
        const was = inSight();
        await go(k);
        if (inSight() === was) out.push(`“${k}” on “${name}” shows nothing`);
        saw.push(inSight());
        // Another day, so that the next one has something new to show.
        for (const i of [1, 2, 3]) if (i) await go('ArrowLeft');
      }
    }
    if (!line || !/\btime\b/i.test(name ?? '')) continue;
    // The line through time by key, and by hand: what the finger chose stays when it lifts. A week has days to stand on.
    await act(async () => line.reach('week'));
    line.now();
    await go('ArrowLeft');
    if (line.moment.is !== 'then') out.push(`arrow left on “${name}” doesn’t lead into the past`);
    line.now();
    await go('ArrowRight');
    if (line.moment.is !== 'if') out.push(`arrow right on “${name}” doesn’t lead to “if”`);
    out.push(...(await drags(it, line)));
  }
  return out;
}

/** Enter in a field does what the button beside it says it does. */
async function fields(): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < here('input:not([type=checkbox],[type=radio],[type=range],[type=file])').length; i++) {
    const field = here('input:not([type=checkbox],[type=radio],[type=range],[type=file])')[i] as HTMLInputElement,
      // A code has a button of its own beside it.
      code = /authenticator/.test(field.getAttribute('aria-label') ?? ''),
      own = field.form && here('button').find((x) => field.form!.contains(x) && (x as HTMLButtonElement).type === 'submit'),
      main = (): HTMLElement | undefined =>
        own?.isConnected ? own : here('button').find((x) => !x.closest('.after') && (code ? /^Confirm\b/ : /\bEnter$/).test(wordsOf(x)));
    // The leverage has a window of its own, and Enter only ends the typing there.
    if (field.closest('.marginChoices')) continue;
    if (field.inputMode === 'decimal' && !field.readOnly) {
      // Where the arrows change a number, up is more and down is less.
      await typeIn(field, '50');
      const at = [Number(field.value)];
      for (const k of ['ArrowUp', 'ArrowDown', 'ArrowDown']) {
        await key(field, k);
        at.push(Number(field.value));
      }
      if (new Set(at).size > 1 && !(at[1]! > at[0]! && at[2]! < at[1]! && at[3]! < at[2]!))
        out.push(`the arrows in “${field.getAttribute('aria-label') ?? field.placeholder}” make ${at.join(', ')}`);
    }
    await typeIn(field, code ? '123456' : isAddress(field) ? ADDRESS : field.max && Number(field.max) < 50 ? field.max : '50');
    await settle();
    pressable('');
    const b = main();
    if (!b || !field.isConnected) continue;
    opened.length = calls.length = 0;
    await press(b);
    const by = JSON.stringify([...opened, ...calls]);
    if (by === '[]' || !field.isConnected || QUIET.test(wordsOf(b))) continue;
    met.fields++;
    opened.length = calls.length = 0;
    if (code) await typeIn(field, '123456');
    if (await key(field, 'Enter')) await act(async () => field.form?.requestSubmit());
    const with_ = JSON.stringify([...opened, ...calls]);
    if (with_ !== by)
      out.push(
        `Enter in “${field.getAttribute('aria-label') ?? wordsOf(field.closest('label') ?? field)}” opens ${with_} and “${wordsOf(b)}” ${by}`,
      );
  }
  return out;
}

// ---- the three products whole, with the browser's own way back
const word = (el: Element): string => wordsOf(el).split(' ')[0]!;
const button = (words: string | RegExp, where: ParentNode = document): HTMLElement => {
  const b = [...where.querySelectorAll<HTMLElement>('button')].find(
    (x) =>
      !isAway(x) &&
      !x.closest('.sh-head:not([data-any])') &&
      (typeof words === 'string' ? wordsOf(x).startsWith(words) : words.test(wordsOf(x))),
  );
  if (!b) throw new Error(`no button “${words}”`);
  return b;
};
const WAYS_OUT = ['cross', 'Escape', 'Back', 'veil'];
const lies = (): Element | undefined => {
  const all = document.getElementsByTagName('*');
  for (let i = all.length; i--;) {
    const x = all[i]!,
      is = x.getAttribute('class') ?? '';
    if (x.localName !== 'dialog' && !/(^| )stage( |$)/.test(is) && x.getAttribute('role') !== 'dialog') continue;
    if (/(^| )sh( |$)/.test(is) && !/(^| )on( |$)/.test(is)) continue;
    if (!x.closest('[style*="display: none"],[popover]')) return x;
  }
  return undefined;
};
const back = async (): Promise<void> => {
  history.back();
  await settle();
};
const PRODUCTS: [string, (p: Plug) => JSX.Element][] = [
  ['Mac', (p) => <Glass plug={p} at={{ room: 'home' }} leave={(v) => void opened.push(v)} href={address} />],
  ['phone', (p) => <Phone plug={p} at={{ room: 'home' }} leave={(v) => void opened.push(v)} href={address} />],
];

// ---- the laws
/** What may wait although everything is known: for something typed or chosen first, or at the end of a way. */
const WAITS =
  /^View positions$|^(Reset defaults|Type how much|Review( exits| leverage| margin)?( Enter)?$|It stands here|Stop loss already set here|U Dollars|Rename$|New list$|Later weeks|Go on Enter|Choose who gets it|Review · (long|short) \w+ Enter$|Confirm( the code Enter)?$|Reset$|Hold to |–$)/;
/** What says itself why it waits, what would send something, and the picture that nobody can draw here. */
const NEVER =
  /stands here|already set here|\|Saved\||U Dollars|\|UDollars|\|(Undo|Redo)Alt|\|Review leverage\||Type how much|Choose who|\|Alert setEnter\||\|–\||Hold to |active\|Review Enter|\|Confirm (cancel|close|sell|buy)\b|\|Copy\|/;
/** How often each law had something to look at: one that never has holds nothing. */
const met = {
  screens: 0,
  keys: 0,
  fields: 0,
  pairs: 0,
  sliders: 0,
  again: 0,
  now: 0,
  clears: 0,
  sets: 0,
  ends: 0,
  answers: 0,
  rows: 0,
  points: 0,
  lines: 0,
  asked: 0,
};
// Catches: a button that opens another coin, order, move, line or person than it names, keeps the one from before, stays dead after what it waited for came, or a second press, Enter, Escape or an arrow that does something else; the types are right either way, and the tests of one screen press only their own buttons.
/** What the laws beside `pressAll` are about, each by its words without what they name. */
const controls = (): string[] =>
  here('button[aria-expanded],button[aria-selected],button[aria-checked],button[aria-pressed],input,select,textarea,[role=slider]').map(
    (x) =>
      `${x.localName} ${x.getAttribute('role') ?? ''} ${x.className} ${/input|select|textarea/.test(x.localName) ? `${wordsOf(x)} ${x.closest('label')?.textContent} ${x.getAttribute('aria-label')} ${x.textContent} ${x.parentElement!.className}` : plainly(wordsOf(x))}`,
  );
const held = new Map<string, Set<string>>();
// Pro's files come when it is switched on, and the curve beside the desk's order sooner or later: with them here every run looks at the same page.
beforeAll(() => Promise.all([ProForm.prefetch(), extrasHere(), moreSheetsHere()]));
it.each(SCREENS)(
  '%s: what came late or was another before leads where it says, and no button is dead',
  async (_name, page, draw, before) => {
    product = _name.split(' ')[0]!;
    onto = _name;
    const anew = async (): Promise<void> => {
      await show(<b />);
      await show(draw(plugOf()));
    };
    boxesFull = _name === 'desk' || AS[_name] === 'desk';
    if (AS[_name]) {
      // Run by itself it first looks at the screen it is a state of, which else came before it.
      const first_: Screen[] = [];
      for (let of: string | undefined = AS[_name]; of && !pressed.has(of); of = AS[of])
        first_.unshift(...SCREENS.filter(([x]) => x === of));
      for (const [name, about_, base] of first_) {
        const full: typeof boxesFull = boxesFull;
        boxesFull = name === 'desk' || AS[name] === 'desk';
        const from = async (): Promise<void> => {
          await show(<b />);
          await show(base(plugOf()));
        };
        await from();
        await pressAll(about_, name, from);
        await show(<b />);
        forget();
        boxesFull = full;
      }
      // Only what is new in this state is left to press.
      await show(draw(plugOf()));
      expect(await pressAll(page, _name, anew)).toEqual([]);
      met.screens++;
      return;
    }
    // What was asked for came late, and everything on the screen came alive with it…
    first = 'loading';
    await show(draw(plugOf()));
    await act(async () => answer());
    await settle();
    // An extra draws nothing until its file is here, so no "Opening…" tells of it. Read before that, the page is compared with a fuller one below.
    await act(async () => vi.dynamicImportSettled());
    // Catches: a page that never came, compared with itself and called fine.
    expect(box.textContent).not.toMatch(/Opening…/);
    const late = shown();
    const asleep = [...box.querySelectorAll('button:disabled,button[aria-disabled=true],input:disabled,select:disabled,textarea:disabled')]
      .filter((b) => !isAway(b))
      .map((b) => (b.localName === 'button' ? wordsOf(b) : `${b.getAttribute('aria-label') ?? b.closest('label')?.textContent}`));
    // With everything known a button waits only for a hand.
    expect(asleep.filter((w) => !WAITS.test(w))).toEqual([]);
    const wrong = [];
    // One whose controls all stood on another page of the same product was held to the rest already.
    const holds = controls(),
      had = held.get(_name.split(' ')[0]!) ?? new Set();
    held.set(_name.split(' ')[0]!, new Set([...had, ...holds]));
    const all = [clears, keys, ends, saysDone, toNow, calendar, points];
    if (holds.some((x) => !had.has(x))) {
      // What is set comes first: a tab that another law presses would take it away.
      all.unshift(sets);
      all.push(folds, choices, again, fields, pairs, arrows);
      // On a page that only shows, nothing had to be chosen, so what is chosen first can go again.
      if (/activity|markets$/.test(_name)) all.unshift(again);
    }
    for (const law of all) wrong.push(...(await law()));
    await act(async () => root.render(null));
    forget();
    // …and with another account's lists and another coin before it, nothing of those stays.
    first = 'another';
    const plug = plugOf();
    await show((before ?? draw)(plug));
    await act(async () => answer());
    await show(draw(plug));
    expect(shown()).toEqual(late);
    expect([...wrong, ...(await pressAll(page, _name, anew))]).toEqual([]);
    met.screens++;
  },
);
// Catches: the desk’s search showing another market than the one that was typed, or staying in the way; the types only know that it is a market.
it('the desk: a market typed in the search and Enter show that market', async () => {
  const wrong: string[] = [];
  await show(desktop(plugOf()));
  // By its name or by its letters, by turns.
  for (const [i, [id, name]] of COINS.slice(2).entries()) {
    const words = i ? name : id.toLowerCase();
    opened.length = 0;
    await key(document.body, 'k', { ctrlKey: true });
    await settle();
    await typeIn(document.querySelector<HTMLInputElement>('dialog[open] input[role=combobox]')!, words);
    await settle();
    await key(document.activeElement!, 'Enter');
    await settle();
    const at = (opened as Dest[]).findLast((d) => d?.market)?.market;
    if (at?.split('-')[0] !== id) wrong.push(`“${words}” and Enter show ${at ?? 'nothing'}`);
    if (document.querySelector('dialog[open]')) wrong.push(`the search stays over ${id}`);
    await allShut();
  }
  expect(wrong).toEqual([]);
});
// Catches: a command of the desk’s search that opens another window, room or desk than it says; its rows and the desk’s buttons are two lists.
it('the desk: a command typed in the search does what it says', async () => {
  boxesFull = ['positions', 'orders', 'history', 'funding', 'book', 'trades'];
  await show(desktop(plugOf()));
  const wrong: string[] = [],
    charts = (): string | undefined => wordsOf(button(/^How many charts/)).match(/now (\d)/)?.[1],
    boxes = (): (string | null)[] => here('button[aria-label$=" box"]').map((b) => b.getAttribute('aria-label')),
    over = (): string => {
      const d = modal();
      return d ? `${d.getAttribute('aria-label') ?? ''} ${wordsOf(d)}`.slice(0, 300) : '';
    };
  let was = boxes(),
    was2 = was;
  const does: [string, () => boolean][] = [
    ['Watchlist', () => /watchlist/i.test(over())],
    ['Shortcuts', () => /keys/i.test(over())],
    ['Desk settings', () => /settings/i.test(over())],
    ['Trading account', () => /account/i.test(over())],
    ['What can hurt me?', () => /hurt/i.test(over())],
    ['Can I walk away?', () => /walk away/i.test(over())],
    ['Order book and trades', () => /order book/i.test(over())],
    ['Open Chart focus', () => here('button[aria-pressed=true]').some((b) => wordsOf(b).includes('Chart focus'))],
    ['Open Trading', () => here('button[aria-pressed=true]').some((b) => /^Trading\b/.test(wordsOf(b)))],
    ['2 charts', () => charts() === '2'],
    ['1 chart', () => charts() === '1'],
    ['Add Open orders', () => boxes().length === was.length + 1 || here('[role=tab]').some((t) => wordsOf(t).startsWith('Open orders'))],
    ['Undo layout change', () => boxes().join() === was2.join()],
    ...['Markets', 'Money', 'Activity', 'Account'].map((w): [string, () => boolean] => [
      w,
      () => (opened as Dest[]).some((d) => d['room'] === w.toLowerCase()),
    ]),
    ['Home', () => (opened as Dest[]).some((d) => d['room'] === 'home')],
    [
      'Add Order book',
      () =>
        boxes().join() !== was.join() &&
        boxes()
          .filter((x) => !was.includes(x))
          .join() === 'Order book box',
    ],
    ['Undo layout change', () => boxes().join() === was2.join()],
    ['Add Bollinger', () => /Bollinger|BB/.test(inSight())],
  ];
  for (const [words, done] of does) {
    opened.length = 0;
    was2 = was;
    was = boxes();
    await key(document.body, 'k', { ctrlKey: true });
    await settle();
    await typeIn(document.querySelector<HTMLInputElement>('dialog[open] input[role=combobox]')!, words);
    await settle();
    await key(document.activeElement!, 'Enter');
    await settle();
    if (!done()) wrong.push(`“${words}”: ${over() || JSON.stringify(opened)}`);
    await allShut();
  }
  expect(wrong).toEqual([]);
});
/** The coin that a text names first. */
const firstCoin = (words: string): string | undefined =>
  COINS.map(([id, name]) => [words.search(new RegExp(`\\b(${id}|${name})\\b`)), id] as const)
    .filter(([at]) => at >= 0)
    .sort(([a], [b]) => a - b)[0]?.[1];
// Catches: a box that a menu adds, doubles, closes or turns to another market, and that is another box or another market than the menu says; the desk's own tests ask its store, not its menus.
it('the desk: what a menu says of the boxes is what they become', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const boxes = (): string[] =>
      here('button[aria-label$=" box"]:not([aria-label="Add a box"])')
        .map((b) => b.getAttribute('aria-label')!.slice(0, -4))
        .sort(),
    menu = async (opens: string, says: string | RegExp): Promise<void> => {
      await press(button(opens));
      await settle();
      await press(button(says, document.querySelector('[data-open-popover]')!));
      await settle();
    };
  for (const name of ['Order book', 'Trades', 'Watchlist', 'Open orders', 'Market bar']) {
    const was = boxes();
    await menu('Add a box', name);
    const now = boxes();
    // A list can join the box of its like, as a tab.
    if (now.length === was.length) expect(here('[role=tab][aria-selected=true]').some((t) => wordsOf(t).startsWith(name))).toBe(true);
    else expect(now).toEqual([...was, name].sort());
  }
  for (const name of ['Trading', 'Order book']) {
    // What shared its place with a closed one stays, under its own name.
    const count = (): number => boxes().filter((x) => x === name).length,
      was = count();
    await menu(`${name} box`, 'Duplicate');
    expect([name, count()]).toEqual([name, was + 1]);
    await menu(`${name} box`, 'Close');
    expect([name, count()]).toEqual([name, was]);
  }
  const many = (name: string): number => boxes().filter((x) => x === name).length,
    were = many('Watchlist'),
    books = many('Order book');
  await menu('Order book box', 'Duplicate');
  await menu('Order book box', 'Watchlist');
  expect([many('Watchlist'), many('Order book')]).toEqual([were + 1, books]);
  await menu('Watchlist box', 'Close');
  // With the order it takes the whole desk along; alone only itself, and its mark says which market it shows.
  // Typed and with Enter.
  const pick = async (coin: string): Promise<string | undefined> => {
    await menu('Order book box', 'Change market');
    opened.length = 0;
    const field = here('input[aria-label="Find market"]')[0] as HTMLInputElement;
    await typeIn(field, coin);
    if (await key(field, 'Enter')) await act(async () => field.form!.requestSubmit());
    await settle();
    return (opened as Dest[]).findLast((d) => d?.market)?.market?.split('-')[0];
  };
  await menu('Order book box', 'Fill the desk');
  await menu('Order book box', 'Back to the desk');
  const marks = (): boolean => here('button.boxMark').some((x) => wordsOf(x).includes('DOGE'));
  expect(await pick('SOL')).toBe('SOL');
  // A press on a row takes that row's market, once, and not also the first one of the list (#19444).
  await menu('Order book box', 'Change market');
  opened.length = 0;
  const rows = here('button.pickRow');
  expect(wordsOf(rows[0]!).startsWith('ETH')).toBe(false);
  await press(rows.find((x) => wordsOf(x).startsWith('ETH'))!);
  await settle();
  expect((opened as Dest[]).flatMap((d) => d?.market ?? [])).toEqual(['ETH-PERP']);
  expect(marks()).toBe(false);
  await menu('Order book box', 'Alone');
  for (const group of ['Group 3', 'Group 2']) {
    await press(button(new RegExp(group), document.querySelector('[data-open-popover]')!));
    const on = here('[aria-label^="Changes market"] button[aria-pressed=true]').map(wordsOf);
    expect([on.length, on[0]!.includes(group)]).toEqual([1, true]);
  }
  await press(button('Alone', document.querySelector('[data-open-popover]')!));
  expect(here('[aria-label^="Changes market"] button[aria-pressed=true]').map(wordsOf)).toEqual(['Alone']);
  // This one stays open for the next choice.
  await escape(document.querySelector<HTMLElement>('[data-open-popover]'));
  await pick('DOGE');
  expect(marks()).toBe(true);
});
// Catches: a list of units whose arrows go the wrong way, that chooses another unit than the lit one, or that Escape leaves open; the ticket’s tests press its words and never its keys.
it('the desk: the list of units is walked with the arrows, and Enter takes the one that is lit', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const it = (): HTMLElement => box.querySelector<HTMLElement>('button[role=combobox][aria-haspopup=listbox]')!,
    all = (): string[] => [...box.querySelectorAll('.unitPick [role=option]')].map(wordsOf),
    lit = (): number => [...box.querySelectorAll('.unitPick [role=option]')].findIndex((x) => x.classList.contains('active'));
  await key(it(), ' ');
  const words = all(),
    seen: number[] = [];
  expect(words.length).toBeGreaterThan(1);
  for (const k of ['End', 'Home', 'ArrowDown', 'ArrowUp', 'End']) {
    await key(it(), k);
    seen.push(lit());
  }
  expect(seen).toEqual([words.length - 1, 0, 1, 0, words.length - 1]);
  await key(it(), 'Escape');
  expect(all()).toEqual([]);
  for (const k of ['End', 'Home']) {
    await key(it(), 'ArrowDown');
    await key(it(), k);
    await key(it(), 'Enter');
    expect([all(), wordsOf(it()).startsWith(words[k === 'Home' ? 0 : words.length - 1]!)]).toEqual([[], true]);
  }
});
// Catches: a choice that a mouse makes as it goes down and that Enter doesn’t make at all; every other press here begins with a mouse.
it('what a mouse chooses as it goes down, the keyboard chooses too', async () => {
  const wrong: string[] = [];
  let same = 0;
  let on = '';
  // One screen after the other: it is drawn anew only when a press took the next button away.
  for (const [name, says] of [...EARLY.values()].sort(([a], [b]) => a.localeCompare(b))) {
    const screen = SCREENS.find(([x]) => x === name);
    if (!screen) continue;
    const find = (): HTMLElement | undefined => here('button').find((x) => wordsOf(x) === says && chosenOf(x) !== 'true');
    let b = on === name ? find() : undefined;
    if (!b) {
      on = name;
      boxesFull = name === 'desk' || AS[name] === 'desk';
      await show(<b />);
      await show(screen[2](plugOf()));
      b = find();
    }
    if (!b) continue;
    same++;
    opened.length = 0;
    if (!(await changes(() => act(async () => b.click()))) && !opened.length) wrong.push(`Enter on “${says}” does nothing`);
  }
  // The account opens at the first touch of a mouse, and for a key as well.
  for (const how of ['mousedown', 'click']) {
    wayBack();
    await show(<b />);
    await show(PRODUCTS[0]![1](frozen(plugOf())));
    const b = box.querySelector<HTMLElement>('.me [data-goes=account]')!;
    opened.length = 0;
    const did = await changes(() => act(async () => void b.dispatchEvent(new MouseEvent(how, { bubbles: true, cancelable: true }))));
    if (!did && !opened.length) wrong.push(`${how} on “${wordsOf(b)}” does nothing`);
  }
  expect([wrong, same > 1]).toEqual([[], true]);
});
// Catches: a page that stopped or didn’t come, whose “Open it again” or “Close” does nothing; it is seen only when something broke.
it('a page that stopped or didn’t come can be opened again and closed', async () => {
  const did: string[] = [];
  let bad = true;
  const Page = (): JSX.Element => {
    if (bad) throw new Error('stopped');
    return <i>It is here</i>;
  };
  vi.stubGlobal('reportError', () => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await show(
    <Guard close={() => void did.push('closed')}>
      <Page />
    </Guard>,
  );
  // It starts again by itself once; after that somebody decides.
  await settle();
  await settle();
  await press(button('Close', box));
  bad = false;
  await press(button('Open it again', box));
  did.push(box.textContent!);
  await show(<Waits way={{ failed: true, again: () => void did.push('again') }} shut={() => void did.push('shut')} />);
  await press(button('Open it again', box));
  await press(button('Close', box));
  await press(box.querySelector<HTMLElement>('.later-veil')!);
  // Only the page that was broken here on purpose broke.
  expect([did, broke.splice(0).every((x) => x.startsWith('Error: stopped'))]).toEqual([
    ['closed', 'It is here', 'again', 'shut', 'shut'],
    true,
  ]);
});
// Catches: a line of the chart’s own menu that buys where it says sell, at another price than the one that was pointed at, or not at all, a drawing’s bar that does something else, and a line that an arrow moves the other way; the chart’s tests ask its sums and never open its menu.
it('the desk: what the chart offers at a price happens at that price, and its lines go where the arrows say', async () => {
  const wrong: string[] = [];
  await show(desk(<>{parts.filter((x) => x.kind === 'chart').map(boxed)}</>, priced(plugOf())));
  await settle();
  const sheet = box.querySelector<HTMLElement>('canvas[role=application]')!,
    menu = (): HTMLElement | null => box.querySelector<HTMLElement>('[role=menu].here'),
    items = (): HTMLElement[] => [...menu()!.querySelectorAll<HTMLElement>('[role=menuitem]')],
    ask = async (y: number): Promise<string> => {
      if (menu()) await escape(menu()!);
      await act(
        async () => void sheet.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: y })),
      );
      return menu()!
        .getAttribute('aria-label')!
        .replace(/^At |,/g, '');
    },
    take = async (says: string): Promise<void> => {
      opened.length = calls.length = 0;
      await press(items().find((x) => wordsOf(x).startsWith(says))!);
      await settle();
      if (menu()) wrong.push(`the menu stays over “${says}”`);
    };
  for (const y of [260, 640]) {
    const at = Number(await ask(y));
    // The arrows walk its lines, from the first as well as from the last.
    await key(menu()!, 'ArrowDown');
    const top = document.activeElement;
    await key(top!, 'ArrowUp');
    const end = document.activeElement;
    if (top !== items()[0] || end !== items().at(-1)) wrong.push(`the arrows lead to “${wordsOf(top!)}” and “${wordsOf(end!)}”`);
    for (const [says, side] of [
      ['Buy', 'long'],
      ['Sell', 'short'],
    ] as const) {
      await ask(y);
      await take(says);
      const got = opened[0] as { side?: string; price?: string } | undefined;
      if (got?.side !== side || Number(got.price) !== at) wrong.push(`“${says} limit here” at ${at} is ${JSON.stringify(opened)}`);
    }
    await ask(y);
    await take('Alert me here');
    if (!calls.join().includes(String(at))) wrong.push(`an alert at ${at} is ${calls.join()}`);
    await ask(y);
    await take('Copy price');
    if (!calls.join().replace(/,/g, '').includes(String(at))) wrong.push(`the price ${at} is copied as ${calls.join()}`);
  }
  for (const says of ['4h', '1W']) {
    await ask(260);
    await press(button(says, menu()!));
    const on = [...menu()!.querySelectorAll('[aria-pressed=true]')].map(wordsOf).join();
    if (on !== says) wrong.push(`“${says}” was pressed and “${on}” is chosen`);
  }
  // A drawing, and the small bar that belongs to it.
  const bar = (): HTMLElement | null => box.querySelector<HTMLElement>('.picked'),
    note = (): HTMLInputElement | null => box.querySelector<HTMLInputElement>('input.note'),
    draws = async (): Promise<number> => {
      const b = box.querySelector<HTMLElement>('.chart.panel button[aria-label="Draw"]')!;
      await press(b);
      const n = /Remove all (\d+)/.exec(document.querySelector('[data-open-popover]')!.textContent!)?.[1];
      await escape(document.querySelector('[data-open-popover]')!);
      return Number(n ?? 0);
    };
  await ask(260);
  await take('Draw a level');
  // The bar's files come with the first drawing.
  await act(async () => void (await import('./ui/desk/chart/Drawn')));
  await settle();
  if ((await draws()) !== 1) wrong.push('no level was drawn');
  for (const ink of ['sky', 'rose']) {
    await press(button(ink, bar()!));
    if (wordsOf(bar()!.querySelector('.swatches .on')!) !== ink) wrong.push(`the drawing isn’t ${ink}`);
  }
  await press(button('Lock', bar()!));
  await press(button('Unlock', bar()!));
  for (const [typed, end, stays] of [
    ['mine', 'Enter', 'mine'],
    ['other', 'Escape', 'mine'],
  ] as const) {
    await press(button('Words Words', bar()!));
    await typeIn(note()!, typed);
    await key(note()!, end);
    if (note()) wrong.push(`${end} leaves the note open`);
    await press(button('Words Words', bar()!));
    if (note()!.value !== stays) wrong.push(`“${typed}” and ${end} leave “${note()!.value}”`);
    await key(note()!, 'Escape');
  }
  await press(button('Copy Copy', bar()!));
  if ((await draws()) !== 2) wrong.push('“Copy” makes no second one');
  await press(button('Remove Remove', bar()!));
  if ((await draws()) !== 1) wrong.push('“Remove” leaves it');
  for (const [says, n] of [
    [/^Undo/, 2],
    [/^Remove all/, 0],
  ] as const) {
    await press(box.querySelector<HTMLElement>('.chart.panel button[aria-label="Draw"]')!);
    await press(button(says, document.querySelector('[data-open-popover]')!));
    if (document.querySelector('[data-open-popover]')) await escape(document.querySelector('[data-open-popover]')!);
    if ((await draws()) !== n) wrong.push(`${says} leaves ${await draws()}`);
  }
  await ask(260);
  await take('Draw a level');
  for (const [says, n] of [
    ['Copy the drawing', 2],
    ['Remove the drawing', 1],
  ] as const) {
    await ask(260);
    await take(says);
    if ((await draws()) !== n) wrong.push(`“${says}” leaves ${await draws()}`);
  }
  // Every line that stands on the chart goes up with arrow up and down with arrow down, and Escape puts it back before anything is asked.
  let moved = 0;
  for (const says of [...box.querySelectorAll('.markKeys button')].map(wordsOf).filter((x) => /Arrows move it/.test(x))) {
    const was = Number(/[\d,.]*\d/.exec(says)![0].replace(/,/g, ''));
    for (const [keys, way] of [
      [['ArrowUp', 'Escape', 'ArrowDown'], -1],
      [['ArrowDown', 'Escape', 'ArrowUp'], 1],
    ] as const) {
      const b = [...box.querySelectorAll<HTMLElement>('.markKeys button')].find((x) => wordsOf(x) === says);
      if (!b) continue;
      await act(async () => b.focus());
      opened.length = calls.length = 0;
      for (const k of keys) await key(b, k);
      await key(b, 'Enter');
      await settle();
      const prices = (JSON.stringify([opened, calls]).match(/\d+(\.\d+)?/g) ?? [])
        .map(Number)
        .filter((n) => n !== was && Math.abs(n / was - 1) < 0.01);
      if (!prices.length || prices.some((n) => Math.sign(n - was) !== way))
        wrong.push(`“${says}” with ${keys.join(', ')} asks ${JSON.stringify([opened, calls])}`);
      else moved++;
      await act(async () => b.blur());
    }
  }
  // The chart itself: Enter takes the price that the arrows chose.
  const taken: number[] = [];
  for (const keys of [['ArrowLeft'], ['ArrowLeft', 'ArrowUp'], ['ArrowLeft', 'ArrowDown']]) {
    opened.length = 0;
    for (const k of [...keys, 'Enter']) await key(sheet, k);
    taken.push(Number((opened[0] as { price?: string } | undefined)?.price));
    await key(sheet, 'Escape');
  }
  if (!(taken[1]! > taken[0]! && taken[2]! < taken[0]!)) wrong.push(`the arrows of the chart take ${taken.join(', ')}`);
  // A closed trade that is played again stops where one goes, and Escape ends it.
  const again = (): HTMLElement | null => box.querySelector<HTMLElement>('.replay');
  await press(box.querySelector<HTMLElement>('.chart.panel button[aria-label="Replay"]')!);
  await press(document.querySelector<HTMLElement>('[data-open-popover] button')!);
  await settle();
  const moment = again()!.querySelector<HTMLInputElement>('input[type=range]')!;
  for (const [k, at] of [
    ['End', '1000'],
    ['Home', '0'],
  ] as const) {
    await key(moment, k);
    if (moment.value !== at) wrong.push(`${k} goes to ${moment.value}`);
  }
  await press(button('Play', again()!));
  if (!again()!.querySelector('[aria-label=Pause]')) wrong.push('“Play” doesn’t play');
  await typeIn(moment, '500');
  if (moment.value !== '500' || again()!.querySelector('[aria-label=Pause]')) wrong.push(`the moment 500 is ${moment.value}`);
  await key(document.body, 'Escape');
  if (again()) wrong.push('Escape leaves the trade that is played again');
  expect([wrong, moved > 2]).toEqual([[], true]);
});
// Catches: a choice in the chart’s own menus that becomes another one, stays when it is taken back, or a study, a comparison or a length of candles that isn’t the one that was pressed or typed; the chart’s tests ask its sums and not its bar.
it('the desk: what the bar of the chart is told is what the chart becomes', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const open = (): HTMLElement => document.querySelector<HTMLElement>('[data-open-popover]')!,
    menu = async (says: string): Promise<HTMLElement> => {
      if (!open()) await press(box.querySelector<HTMLElement>(`.chart.panel button[aria-label="${says}"]`)!);
      return open();
    },
    on = (): string[] => [...open().querySelectorAll('[aria-pressed=true]')].map(wordsOf),
    shut = async (): Promise<void> => void (open() && (await escape(open()))),
    legend = (): string => [...box.querySelectorAll('.legend')].map(wordsOf).join(' '),
    write = async (field: string, words: string): Promise<HTMLInputElement> => {
      const f = open().querySelector<HTMLInputElement>(`input[aria-label="${field}"]`)!;
      await typeIn(f, words);
      return f;
    },
    wrong: string[] = [];
  for (const name of ['Chart type', 'Draw']) {
    const all = [...(await menu(name)).querySelectorAll('[aria-pressed]:not(.tool)')].map(wordsOf);
    expect(all.length).toBeGreaterThan(3);
    for (const says of all) {
      await menu(name);
      await press(button(says, open()));
      await menu(name);
      if (!on().includes(says)) wrong.push(`“${says}” was pressed and “${on().join()}” is chosen`);
    }
    // A tool goes back into its place with a second press.
    if (name === 'Draw') {
      await press(button(all.at(-1)!, open()));
      await menu(name);
      if (open().querySelector('[aria-pressed=true]:not(.tool)')) wrong.push(`“${all.at(-1)}” is held after a second press`);
      const pins = (): HTMLElement[] => [...open().querySelectorAll<HTMLElement>('.tool[aria-pressed]')],
        held = (): string =>
          pins()
            .map((x) => x.getAttribute('aria-pressed'))
            .join();
      for (const n of [0, 1]) {
        const was = held().split(',');
        await press(pins().at(n)!);
        const now = held().split(',');
        if (now.filter((x, i) => x !== was[i]).length !== 1 || now[n] === was[n])
          wrong.push(`pin ${n} of the tools made ${was} into ${now}`);
      }
    }
    await shut();
  }
  const average = (): HTMLElement => box.querySelector<HTMLElement>('button[title="Average of the last 20 candles"]')!;
  for (const n of [0, 1]) {
    const was = average().getAttribute('aria-pressed');
    await press(average());
    if (average().getAttribute('aria-pressed') === was) wrong.push(`press ${n + 1} on the average does nothing`);
  }
  const row = (): string[] => [...box.querySelectorAll('.intervals>button[aria-pressed]')].map(wordsOf),
    now = (): string[] => [...box.querySelectorAll('.intervals>button[aria-pressed=true]')].map(wordsOf);
  await menu('All intervals');
  const f = await write('Your own interval', '45m');
  await act(async () => f.form!.requestSubmit());
  if (now().join() !== '45m') wrong.push(`45m was typed and ${now().join()} is shown`);
  for (const n of [0, -1]) {
    await menu('All intervals');
    const pins = [...open().querySelectorAll<HTMLElement>('.line')].filter((x) => !row().includes(wordsOf(x.children[0]!))),
      line = pins.at(n)!,
      says = wordsOf(line.children[0]!);
    await press(line.children[1] as HTMLElement);
    if (!row().includes(says)) wrong.push(`“${says}” isn’t kept in the row`);
    await press(line.children[1] as HTMLElement);
    if (row().includes(says)) wrong.push(`“${says}” stays in the row`);
    await press(line.children[0] as HTMLElement);
    if (now().join() !== says) wrong.push(`“${says}” was pressed and ${now().join()} is shown`);
  }
  await shut();
  const studies = 'Indicators and comparisons',
    lines = (): HTMLElement[] => [...open().querySelectorAll<HTMLElement>('.line>button:first-child')],
    // One line for each study that the chart has, and a way to take it off again.
    stand = (): string =>
      lines()
        .filter((b) => b.classList.contains('on') && b.parentElement!.children.length > 1)
        .map((b) => b.firstChild!.textContent!)
        .sort()
        .join(),
    lit = (): string => wordsOf(open().querySelector('.lit') ?? document.createElement('b'));
  await menu(studies);
  for (const n of [0, 1, -1]) {
    const says = lines().at(n)!.firstChild!.textContent!,
      had = stand().split(',').includes(says),
      was = stand()
        .split(',')
        .filter((x) => x && x !== says);
    await press(lines().at(n)!);
    const now = stand();
    if (now !== [...was, says].sort().join()) wrong.push(`“${says}” was pressed and the chart has ${now}`);
    await press(button(`Remove ${says}`, open()));
    if (stand() !== [...was, ...(had ? [says] : [])].sort().join()) wrong.push(`“Remove ${says}” leaves ${stand()}`);
  }
  const find = await write('Find an indicator or a market', 'a'),
    first = lit();
  await key(find, 'ArrowDown');
  const second = lit();
  await key(find, 'ArrowUp');
  if (!first || first === second || lit() !== first) wrong.push(`the arrows lead from “${first}” to “${second}” and “${lit()}”`);
  await write('Find an indicator or a market', 'sol');
  await key(find, 'Enter');
  if (!/SOL against/.test(legend())) wrong.push(`“sol” and Enter show ${legend()}`);
  await key(find, 'Enter');
  if (/SOL against/.test(legend())) wrong.push('SOL stays beside it');
  // A press on the market does the same, and one on its name in the chart takes it away.
  await write('Find an indicator or a market', 'btc');
  await press([...open().querySelectorAll<HTMLElement>('[id^="hit-"]')].find((x) => wordsOf(x).startsWith('BTC'))!);
  if (!/BTC against/.test(legend())) wrong.push(`BTC was pressed and stands not beside it: ${legend()}`);
  await press(button(/^BTC against/, box.querySelector('.legend')!));
  if (/BTC against/.test(legend())) wrong.push('BTC stays beside it after its press');
  await write('Find an indicator or a market', 'bollinger');
  await key(find, 'Enter');
  await shut();
  // One that stands on the chart has its own small window.
  const own = 'button[aria-label$=" settings"][popovertarget]',
    set = async (): Promise<HTMLElement> => {
      if (!open()) await press(box.querySelector<HTMLElement>(`.legend ${own}`)!);
      return open();
    };
  const field = (await set()).querySelector<HTMLInputElement>('input[inputmode=decimal]')!,
    was = Number(field.value);
  await key(field, 'ArrowUp');
  if (!(Number(field.value) > was)) wrong.push(`arrow up makes ${was} into ${field.value}`);
  await key(field, 'ArrowDown');
  if (Number(field.value) !== was) wrong.push(`arrow down leaves ${field.value} where ${was} stood`);
  await typeIn(field, '33');
  if (!/\b33\b/.test(legend())) wrong.push(`33 was typed and the chart says ${legend()}`);
  for (const ink of [0, -1]) {
    const swatch = [...open().querySelectorAll<HTMLElement>('.swatches button')].at(ink)!,
      says = wordsOf(swatch);
    await press(swatch);
    if (on().join() !== says) wrong.push(`the colour ${says} becomes ${on().join()}`);
  }
  for (const [does, then] of [
    ['Hide', 'Show'],
    ['Show', 'Hide'],
  ] as const) {
    await press(button(does, await set()));
    if (!wordsOf(await set()).includes(then)) wrong.push(`“${does}” does nothing`);
  }
  const many = box.querySelectorAll(`.legend ${own}`).length;
  await press(button('Remove', await set()));
  if (box.querySelectorAll(`.legend ${own}`).length !== many - 1) wrong.push('“Remove” keeps it');
  expect(wrong).toEqual([]);
});
// Catches: a scan that opens, clears, saves, removes or brings back another one than its button names; its list goes with the first choice, so a press on each never sees the rest.
it('the desk: a scan of one’s own is opened, cleared, saved, removed and brought back by its name', async () => {
  await show(desk(<>{parts.filter((x) => x.kind === 'scanner').map(boxed)}</>, scanning(plugOf())));
  const face = (): string => wordsOf(here('.scanFace')[0]!),
    menu = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-open-popover]'),
    does = async (says: string | RegExp): Promise<void> => {
      if (!menu()) await press(here('.scanFace')[0]!);
      await settle();
      await press(button(says, menu()!));
      await settle();
    },
    list = async (): Promise<string[]> => {
      if (!menu()) await press(here('.scanFace')[0]!);
      await settle();
      return here('.scanList button[aria-pressed]').map(wordsOf);
    };
  for (const name of ['Fast', 'Quiet']) {
    await does(name);
    expect([face().includes(name), menu()]).toEqual([true, null]);
  }
  await does('Clear');
  expect([face().includes('Quiet'), here('.scanList button[aria-pressed=true]').length]).toEqual([false, 0]);
  const field = here('input[aria-label="Name of this scan"]')[0] as HTMLInputElement;
  await typeIn(field, 'Mine');
  await act(async () => field.form!.requestSubmit());
  await settle();
  expect([face().includes('Mine'), (await list()).length]).toEqual([true, 3]);
  await does('Remove Quiet');
  expect((await list()).some((x) => x.includes('Quiet'))).toBe(false);
  await does('Bring back Quiet');
  expect((await list()).filter((x) => x.includes('Quiet')).length).toBe(1);
});
// Catches: an account to look at that opens another one, and a “Leave view” that stays; whose money is shown is not asked here, only where the buttons lead.
it('the desk: a public account opens by its name or address, and “Leave view” leads back', async () => {
  await show(desktop(onlooker(plugOf())));
  // The account that opens takes the window away.
  const open = async (): Promise<Element> => {
    if (!modal()) await press(button(/^Trading account\b/));
    await settle();
    return modal()!;
  };
  await open();
  calls.length = 0;
  const field = here('input[aria-label="Public address"]')[0] as HTMLInputElement,
    typed = '0x' + 'c'.repeat(40);
  await typeIn(field, typed);
  await act(async () => field.form!.requestSubmit());
  for (const says of ['A large account', 'A quiet account', 'Leave view']) await press(button(says, await open()));
  expect(calls).toEqual([typed, '0x' + 'a'.repeat(40), '0x' + 'b'.repeat(40), 'back'].map((x) => `look ${x}`));
});
// Catches: a box that stopped and can’t be closed or started again; it is seen only when something broke.
it('the desk: a box that stopped can be started again and closed', async () => {
  boxesFull = true;
  vi.stubGlobal('reportError', () => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let bad = true;
  const plug = plugOf(),
    count = (): number => here('.boxBroken').length;
  await show(
    desktop({
      ...plug,
      book: (...x: Parameters<Plug['book']>) => {
        if (bad) throw new Error('stopped');
        return plug.book(...x);
      },
    }),
  );
  await settle();
  const were = count();
  await press(button('Close box'));
  await settle();
  expect([were > 0, count()]).toEqual([true, were - 1]);
  // What went by a slip comes back.
  await press(button('Undo'));
  await settle();
  expect(count()).toBe(were);
  await press(button('Start again', here('.boxBroken')[0]));
  broke.length = 0;
  bad = false;
});
// Catches: a “Back to the top” that stays where it is or says something else; a page that scrolls looks the same to every other law.
it('the phone: what stands small at the top brings the page back to its first line', async () => {
  wayBack();
  await show(PRODUCTS[1]![1](plugOf()));
  const pin = box.querySelector<HTMLElement>('button.pin')!,
    went: unknown[] = [];
  Element.prototype.scrollTo = function (this: Element, ...x: unknown[]) {
    went.push(x[0]);
  } as never;
  await act(async () => pin.click());
  await settle();
  expect([pin.getAttribute('aria-label'), went]).toEqual(['Back to the top', [{ top: 0, behavior: 'smooth' }]]);
});
// Catches: a “Back” of the desk that stays or leads to another market than the one that stood there before a press on a trade, and a box that says it opens in its own window and doesn’t.
it('the desk: a press on a trade turns the desk to it, “Back” leads to the market from before, and a box goes to its own window', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const front = (): string | undefined => (opened as Dest[]).findLast((d) => d?.market)?.market;
  await press(here('.ledger .marketLink').find((x) => firstCoin(wordsOf(x)) === 'BTC')!);
  await settle();
  const to = front();
  await press(here('.backTo')[0]!);
  await settle();
  expect([to, front(), here('.backTo').length]).toEqual(['BTC-PERP', 'ETH-PERP', 0]);
  let went = 0;
  vi.stubGlobal('open', () => void went++);
  await press(button('Order book box'));
  await settle();
  await press(button('Own window', document.querySelector('[data-open-popover]')!));
  expect(went).toBe(1);
});
// Catches: a page about signing in whose only button keeps it open.
it('the desk of a visitor: what asks to sign in over the desk goes with its button', async () => {
  boxesFull = true;
  await show(desktop(ranged(visitor(plugOf()))));
  await press(button('Add a box'));
  await settle();
  await press(button('Exposure', document.querySelector('[data-open-popover]')!));
  await settle();
  await press(here('.riskGuest button')[0]!);
  await settle();
  const was = !!modal();
  if (was) await press(button('Back to the desk', modal()!));
  expect([was, !!modal()]).toEqual([true, false]);
});
// Catches: an Enter that no longer opens the review although the ticket shows it on its button; whoever chose a side with a key stands in no field.
it('the desk: Enter opens the ticket’s review, also where nobody stands in a field', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const size = here('form.orderForm input[inputmode=decimal]').find((x) =>
    /size|amount/i.test(wordsOf(x.closest('.field, div')!) + x.getAttribute('aria-label')),
  ) as HTMLInputElement;
  await typeIn(size, '50');
  await settle();
  act(() => size.blur());
  await key(document.body, 'Enter');
  await settle();
  expect(wordsOf(modal() ?? document.createElement('b'))).toMatch(/ETH/);
});
// Catches: an Enter that adds a panel and reaches the order behind it as well, with a size in the ticket and one press enough to send it.
it.each([null, agreedAs({ market: true, most: AT_ONCE_MOST })])(
  'the desk: while “+” is open, Enter adds the panel and never reaches the order (one-click: %s)',
  async (agreed) => {
    boxesFull = true;
    await show(desktop(but(() => keeps({ 'desk:one-click': agreed }))(plugOf())));
    // happy-dom knows no small windows, and the desk asks for them by this name.
    const find = document.querySelector.bind(document);
    vi.spyOn(document, 'querySelector').mockImplementation((by: string) => find(by.replaceAll(':popover-open', '[data-open-popover]')));
    const size = here('form.orderForm input[inputmode=decimal]').find((x) =>
        /size|amount/i.test(wordsOf(x.closest('.field, div')!) + x.getAttribute('aria-label')),
      ) as HTMLInputElement,
      hinted = (): boolean => !document.querySelector('.desk.boxes')!.hasAttribute('data-adds'),
      depths = (): number => here('[data-box^="depth"]').length;
    await typeIn(size, '50');
    await settle();
    act(() => size.blur());
    const was = calls.length,
      had = depths();
    expect(hinted()).toBe(true);
    await press(button('Add a box'));
    await settle();
    expect(hinted()).toBe(false);
    const heard = vi.fn(),
      depth = button('Depth', document.querySelector('[data-open-popover]')!);
    window.addEventListener('keydown', heard);
    act(() => depth.focus());
    await key(depth, 'Enter');
    expect(heard).not.toHaveBeenCalled();
    // Nor where nothing has the keyboard.
    await key(document.body, 'Enter');
    window.removeEventListener('keydown', heard);
    await settle();
    expect([modal(), calls.length - was, depths() - had]).toEqual([undefined, 0, 0]);
    await press(depth);
    await settle();
    expect([modal(), calls.length - was, depths() - had, hinted(), size.value]).toEqual([undefined, 0, 1, true, '50']);
  },
);
// Catches: arrows on the tabs of a box that lead the wrong way or nowhere, or that open a tab and leave the keyboard behind in the box they hid.
it('the desk: the arrows go from tab to tab', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const list = [...box.querySelectorAll<HTMLElement>('[data-box]:not([hidden]) [role=tablist]')].find(
      (x) => x.querySelectorAll('[data-tab]').length > 2,
    )!,
    tabs = [...list.querySelectorAll<HTMLElement>('[data-tab]')].map((x) => x.dataset['tab']!),
    // The keyboard stands on a tab only when that tab is the open one, in the box that can be seen.
    at = (): number => {
      const tab = document.activeElement?.closest<HTMLElement>('[data-box]:not([hidden]) [role=tab][aria-selected=true]'),
        id = tab?.dataset['tab'];
      return id && tab.closest<HTMLElement>('[data-box]')!.dataset['box'] === id ? tabs.indexOf(id) : -1;
    };
  await act(async () => list.querySelector<HTMLElement>('[aria-selected=true]')!.focus());
  const first = at(),
    went: number[] = [],
    // Once round to the right, over the last tab to the first, and once round to the left.
    ways = [...tabs.map(() => 1), ...tabs.map(() => -1)];
  expect(first).toBeGreaterThanOrEqual(0);
  for (const d of ways) {
    await key(document.activeElement!, d > 0 ? 'ArrowRight' : 'ArrowLeft');
    await settle();
    went.push(at());
  }
  let to = first;
  expect(went).toEqual(ways.map((d) => (to = (to + d + tabs.length) % tabs.length)));
});
// Catches: a “Smaller” that makes the desk bigger, or a size that doesn’t go back; the sums of the size have a test, its buttons none.
it('the desk: its size goes down, up and back by the buttons that say so', async () => {
  const end = openSize('desk', { sharp: 0.8, plain: 0.8 });
  await show(desktop(plugOf()));
  await press(button('Desk settings'));
  await settle();
  const first = pageSize.read()!,
    sizes: number[] = [];
  for (const says of ['Smaller', 'Bigger', 'Bigger', 'Back to the first size']) {
    await press(here('.deskSize button').find((b) => wordsOf(b).includes(says))!);
    sizes.push(Math.sign(Math.round((pageSize.read()! - first) * 100)));
  }
  await act(async () => end());
  expect(sizes).toEqual([-1, 0, 1, 0]);
});
// Catches: a key of the desk’s own that moves, closes or fills another box than it says; they have no button.
it('the desk: Alt with an arrow goes to the box beside, and with Enter that one fills the desk and gives it back', async () => {
  await show(desktop(plugOf()));
  const at = (): string | undefined => document.activeElement?.closest<HTMLElement>('[data-box]')?.dataset['box'],
    boxes = (): number => box.querySelectorAll('[data-box]').length,
    alt = async (k: string): Promise<void> => {
      await key(document.activeElement ?? document.body, k, { altKey: true, code: k });
      await settle();
    },
    all = boxes(),
    tree = (): string =>
      [...box.querySelectorAll<HTMLElement>('[data-box]')].map((x) => `${x.dataset['box']} ${x.getAttribute('style')}`).join();
  const stood = tree(),
    went = new Set<string | undefined>();
  for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await alt(k);
    went.add(at());
  }
  expect([went.size > 1, went.has(undefined), tree() === stood]).toEqual([true, false, true]);
  const was = at();
  await alt('Enter');
  expect([at(), tree() === stood]).toEqual([was, false]);
  await alt('Enter');
  expect([boxes(), tree() === stood]).toEqual([all, true]);
  await alt('Enter');
  const full = tree() !== stood;
  await key(document.activeElement ?? document.body, 'Escape');
  await settle();
  expect([full, tree() === stood]).toEqual([true, true]);
});
// Catches: a desk that is saved, renamed, opened, deleted or brought back under another name than the one that was pressed, or an undo that takes back something else.
it('the desk: a desk of one’s own is saved, renamed, opened, deleted and brought back by its name', async () => {
  await show(desktop(plugOf()));
  const menu = (): HTMLElement => document.querySelector<HTMLElement>('[data-open-popover]')!,
    open = async (): Promise<void> => {
      if (!document.querySelector('[data-open-popover]')) await press(button('Desks'));
      await settle();
    },
    does = async (says: string | RegExp): Promise<void> => {
      await open();
      await press(button(says, menu()));
      await settle();
    },
    write = async (field: string, words: string): Promise<void> => {
      await open();
      const f = here(`input[aria-label="${field}"]`)[0] as HTMLInputElement;
      await typeIn(f, words);
      if (await key(f, 'Enter')) await act(async () => f.form!.requestSubmit());
      await settle();
    },
    names = async (): Promise<string[]> => {
      await open();
      return here('button[aria-label^="Rename "]').map((b) => b.getAttribute('aria-label')!.slice(7));
    },
    on = (): string[] => here('button[aria-pressed=true][title]').map(wordsOf);
  const tree = (): string =>
    here('[data-box]')
      .map((x) => x.dataset['box']!.replace(/\d+$/, ''))
      .sort()
      .join();
  await does('Chart focus');
  const came = tree();
  await key(document.body, 'Escape');
  await press(button('Add a box'));
  await press([...menu().querySelectorAll<HTMLElement>('button')].at(-1)!);
  await settle();
  const more = tree();
  await does('Chart focus back to how it came');
  expect([more === came, tree() === came]).toEqual([false, true]);
  await write('Name for this desk', 'Morning');
  await write('Name for this desk', 'Evening');
  expect(await names()).toEqual(['Morning', 'Evening']);
  for (const name of ['Morning', 'Chart focus', 'Evening']) {
    await does(name);
    expect(on().some((w) => w.includes(name))).toBe(true);
  }
  // Escape leaves the name as it was.
  await does('Rename Morning');
  await typeIn(here('input[aria-label="Name"]')[0] as HTMLInputElement, 'Never');
  await key(document.activeElement!, 'Escape');
  await settle();
  expect([here('input[aria-label="Name"]').length, await names()]).toEqual([0, ['Morning', 'Evening']]);
  await does('Rename Morning');
  await write('Name', 'Noon');
  expect(await names()).toEqual(['Noon', 'Evening']);
  await does('Undo');
  expect(await names()).toEqual(['Morning', 'Evening']);
  await does('Redo');
  expect(await names()).toEqual(['Noon', 'Evening']);
  let went = 0;
  vi.stubGlobal('open', () => void went++);
  await does('Noon in its own window');
  expect(went).toBe(1);
  await does('Delete Noon');
  expect(await names()).toEqual(['Evening']);
  await does(/^Noon Bring back/);
  expect((await names()).sort()).toEqual(['Evening', 'Noon']);
});
/** The rows of a list, which of them is chosen, and the arrows that go from one to the next. */
const WALKS: [string, Draw, string, (row: HTMLElement) => boolean][] = [
  [
    'the markets of the Mac',
    (p) => <Glass plug={p} at={{ room: 'markets' }} leave={(v) => void opened.push(v)} href={address} />,
    '.m-row',
    (r) => r.classList.contains('on'),
  ],
  ['the activity of the Mac', (p) => mac(<ActivityRoom trail={[]} {...way0} />, p), '[data-line]', (r) => r === document.activeElement],
  ['the markets of the desk', desktop, '.workArea .watch button.watchrow', (r) => r.classList.contains('selected')],
];
// Catches: an arrow key that skips a row, stands still or goes the wrong way; nothing else walks a whole list there and back.
it.each(WALKS)('%s: arrow down goes to the next row and arrow up to the one before', async (_name, draw, rows, isOn) => {
  boxesFull = ['watchlist'];
  wayBack();
  await show(draw(plugOf()));
  const all = (): HTMLElement[] => here(rows),
    on = (): number => all().findIndex(isOn),
    step = async (k: string): Promise<number> => {
      await key(document.activeElement ?? document.body, k);
      await settle();
      return on();
    };
  const count = Math.min(all().length, 5);
  expect(count).toBeGreaterThan(1);
  if (on() < 0) {
    all()[0]!.focus();
    if (on() < 0) await step('ArrowDown');
  }
  for (let n = count; on() > 0 && n > 0; n--) await step('ArrowUp');
  const down = [on()],
    up: number[] = [];
  for (let i = 1; i < count; i++) down.push(await step('ArrowDown'));
  for (let i = 1; i < count; i++) up.push(await step('ArrowUp'));
  const order = [...Array(count).keys()];
  expect(down).toEqual(order);
  expect(up).toEqual(order.slice(0, -1).reverse());
});
// Catches: a word of the account’s window or of the line over the chart that opens another window; inside another window each is held to nothing but its own test.
// Catches: Enter in one field of a form that sends another thing than its button, or nothing; a form has up to five fields, and each has its own code for the key.
it('the Mac: Enter in every field of a form does what its button does', async () => {
  const wrong: string[] = [];
  let count = 0;
  for (const page of [
    { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' },
    { k: 'swap', id: 'SOL', way: 'buy' },
    { k: 'alert', id: 'BTC', market: 'BTC-PERP' },
  ] as Page[]) {
    const fields = (): HTMLInputElement[] =>
        [...box.querySelectorAll<HTMLInputElement>('.form input')].filter((f) => f.type === 'text' && !isAway(f)),
      /** What the page is, anew and filled in, after that. */
      after = async (how: () => Promise<unknown>): Promise<string> => {
        await show(<b />);
        await show(mac(<Stage trail={[page]} {...way0} />, plugOf()));
        await typeIn(fields()[0]!, page.k === 'alert' ? '55000' : '50');
        await settle();
        opened.length = calls.length = 0;
        await how();
        await settle();
        return `${JSON.stringify([opened, calls])} ${wordsOf(box.querySelector('.form') ?? box)}`;
      },
      stood = await after(async () => undefined),
      led = await after(() => press(box.querySelector<HTMLElement>('.form button.press:not(.quiet)')!));
    if (led === stood) wrong.push(`the button of ${JSON.stringify(page)} does nothing`);
    await after(async () => undefined);
    for (const i of fields().keys()) {
      count++;
      let says = '';
      const by = await after(async () => {
        const f = fields()[i]!;
        says = f.getAttribute('aria-label') ?? wordsOf(f.closest('label') ?? f);
        await key(f, 'Enter');
      });
      if (by !== led) wrong.push(`Enter in “${says}” of ${JSON.stringify(page)} leads to ${by.slice(0, 120)}`);
    }
  }
  expect(wrong).toEqual([]);
  expect(count).toBeGreaterThan(4);
});
// Catches: a look at a market beside its row that Escape leaves over the page; it comes only while a hand rests there.
it('the desk: what stands beside a row under a resting hand goes with Escape', async () => {
  boxesFull = ['watchlist'];
  await show(desktop(plugOf()));
  const n = (): number => document.getElementsByTagName('*').length,
    before = n();
  await act(async () => {
    const row = here('.watchrow')[1]!;
    row.dispatchEvent(Object.assign(new MouseEvent('pointerover', { bubbles: true }), { pointerType: 'mouse' }));
    vi.advanceTimersByTime(300);
  });
  // Its files come with the first hand that rests on a row.
  await act(async () => void (await import('./ui/desk/parts/PeekCard')));
  await settle();
  const seen = n();
  await key(document.body, 'Escape');
  await settle();
  expect([seen > before, n() < seen]).toEqual([true, true]);
});
// Catches: the search's second key and the button that keeps “what if” doing nothing or what Enter does; both stand beside the first answer, which every other law takes.
it('Mac: Enter with Ctrl takes the other answer, and “Keep it so” does what Enter does', async () => {
  const way = wayBack(),
    url = (): string => way.steps[way.at]!.url;
  await show(PRODUCTS[0]![1](plugOf()));
  const after = async (words: string, more: KeyboardEventInit | null): Promise<string> => {
    const field = await ask('Mac', words);
    if (more) await key(field, 'Enter', more);
    else await press(here('.price-keep,[data-both]')[0]!);
    await settle();
    const out = `${url()} ${inSight()}`;
    await leaveSearch('Mac');
    return out;
  };
  const led = async (words: string, more: KeyboardEventInit | null): Promise<string> => (await after(words, more)).split(' ')[0]!;
  expect([await led('eth', {}), await led('eth', { ctrlKey: true })]).toEqual(['/coin/ETH', '/home']);
  // Of two coins the second one has a button, too.
  expect([await led('btc or eth?', {}), await led('btc or eth?', { ctrlKey: true }), await led('btc or eth?', null)]).toEqual([
    '/coin/BTC',
    '/coin/ETH',
    '/coin/ETH',
  ]);
  const falls = 'what if everything falls 10%',
    was = `${url()} ${inSight()}`,
    kept = await after(falls, {});
  expect([kept !== was, await after(falls, null)]).toEqual([true, kept]);
});
// Catches: arrows that turn a slider the other way; a slider that stands on a screen of its own is met by no walk.
it('the Mac: the arrows make the leverage more and less', async () => {
  await show(mac(<Stage trail={[{ k: 'trade', id: 'SOL', market: 'SOL-PERP', side: 'long' }]} {...way0} />, plugOf()));
  const lever = (): HTMLElement => box.querySelector<HTMLElement>('.lever[role=slider]')!,
    at = (): number => Number(lever().getAttribute('aria-valuenow')),
    went: number[] = [];
  await key(lever(), 'ArrowRight');
  for (const k of ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown']) {
    const was = at();
    await key(lever(), k);
    went.push(at() - was);
  }
  expect(went).toEqual([1, 1, -1, -1]);
});
// Catches: arrows in Activity that walk past a line or the wrong way, and a coin taken off the list that takes the day with it.
it('the Mac: Activity is walked with the arrows, and a coin over its list goes by itself', async () => {
  await show(mac(<ActivityRoom trail={[]} {...way0} />, plugOf()));
  const rows = (): (string | undefined)[] => here('[data-line]').map((x) => x.dataset['line']),
    on = (): number => rows().indexOf((document.activeElement as HTMLElement).dataset['line']),
    find = box.querySelector<HTMLInputElement>('input[aria-label="Filter activity"]')!;
  act(() => find.focus());
  const went: number[] = [];
  for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp']) {
    await key(document.activeElement!, k);
    went.push(on());
  }
  expect(went).toEqual([0, 1, 0]);
  await typeIn(find, 'sol');
  await key(find, 'Escape');
  expect(find.value).toBe('');
  await press(here('.a-src')[0]!);
  await press(here('[data-day]:not(:disabled)').at(-1)!);
  await settle();
  const chips = (): string[] => here('.a-chip').map(wordsOf),
    had = chips(),
    title = wordsOf(box.querySelector('.a-head h2')!);
  await press(here('.a-chip')[0]!);
  await settle();
  expect([had.length, chips().length, wordsOf(box.querySelector('.a-head h2')!)]).toEqual([2, 1, title]);
  // Each side is called what it is, and all of these were long.
  await press(button('Side', box.querySelector('.a-from')!));
  await settle();
  expect(
    here('.a-src .name')
      .map(wordsOf)
      .filter((x) => !x.startsWith('The rest')),
  ).toEqual(['Long']);
});
// Catches: a press beside the name of a row that opens nothing or another row; each list of the desk says for itself that its rows are pressed.
it('the desk: a press on a row opens what its name opens, in every list', async () => {
  const wrong: string[] = [];
  let lists = 0;
  for (const part of parts) {
    if (['chart', 'ticket'].includes(part.kind)) continue;
    await show(desk(boxed(part), plugOf()));
    for (const nth of [0, -1]) {
      const row = (): HTMLElement | undefined =>
        here('tbody tr')
          .filter((x) => x.querySelector('td:first-child button'))
          .at(nth);
      if (!row()) continue;
      lists++;
      const ends: string[] = [];
      for (const at of ['td:first-child button', 'td:not(:first-child):not(.keepSize)']) {
        opened.length = 0;
        const it = [...(row()?.querySelectorAll<HTMLElement>(at) ?? [])].find((x) => !x.querySelector('button,input,a,select'));
        if (!it) continue;
        await press(it);
        await settle();
        ends.push(JSON.stringify(opened));
      }
      if (ends.length > 1 && ends[1] !== ends[0]) wrong.push(`${part.kind}: a press on the row opens ${ends[1]}, its name ${ends[0]}`);
    }
  }
  expect([wrong, lists > 5]).toEqual([[], true]);
});
// Catches: a key that is set for another action than the one that was pressed, and an account to look at that is another one than its button names.
it('the desk: a key of one’s own is the key of its action, and an example opens its own account', async () => {
  await show(desk(<OwnKeys />, plugOf()));
  const all = here('button.shortcut').length;
  for (const n of [0, all - 1]) {
    await press(here('button.shortcut')[n]!);
    await key(here('button.shortcut')[n]!, n ? 'j' : 'y');
    expect(wordsOf(here('button.shortcut')[n]!)).toMatch(n ? /J/ : /Y/);
  }
  const may = (): boolean => (here('input[type=checkbox]')[0] as HTMLInputElement).checked,
    was = may();
  await press(here('input[type=checkbox]')[0]!);
  expect(may()).toBe(!was);
  await show(desktop(reader(plugOf())));
  await press(button('Trading account'));
  await settle();
  calls.length = 0;
  await press(button('An example', modal()!));
  expect(calls).toEqual([`look ${G}`]);
});
// Catches: sizes that are changed in the list and that Escape keeps, Tab jumps over or Enter doesn’t ask about; they are fields of their own, apart from every form.
it('the desk: the sizes to keep are walked with Tab, given up with Escape and asked about with Enter', async () => {
  await show(desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, plugOf()));
  const all = (): HTMLInputElement[] => [...box.querySelectorAll<HTMLInputElement>('.keepSize input')],
    on = (): number => all().indexOf(document.activeElement as HTMLInputElement),
    begin = async (): Promise<void> => void (await press(here('.keepStart')[0]!));
  // A browser gives a field that is selected the keyboard, too.
  vi.spyOn(HTMLInputElement.prototype, 'select').mockImplementation(function (this: HTMLInputElement) {
    if (document.activeElement !== this) this.focus();
  });
  await begin();
  const went = [on()];
  await key(all()[0]!, 'Tab');
  went.push(on());
  await key(all()[1]!, 'Tab', { shiftKey: true });
  went.push(on());
  expect([all().length > 1, went]).toEqual([true, [0, 1, 0]]);
  await key(all()[0]!, 'Escape');
  expect(all().length).toBe(0);
  await begin();
  act(() => (document.activeElement as HTMLElement).blur());
  await key(document.body, 'Escape');
  expect(all().length).toBe(0);
  await begin();
  await typeIn(all()[0]!, '50%');
  await key(all()[0]!, 'Enter');
  await settle();
  const asks = modal() ?? document.querySelector('dialog,[role=dialog]');
  expect(asks ? wordsOf(asks) : '').toMatch(/BTC|ETH/);
  vi.mocked(HTMLInputElement.prototype.select).mockRestore();
});
// Catches: an answer about what comes next that opens another page than the list it is cut from.
it('the desk: “What comes next?” leads to the whole list', async () => {
  await show(desktop(plugOf()));
  await ask('desk', 'what comes next?');
  for (let n = 0; n < 50 && !modal()!.querySelector('.minor'); n++) await act(waits.turn);
  await press(modal()!.querySelector<HTMLElement>('.minor')!);
  await settle();
  expect((opened as Dest[]).findLast((d) => d?.['room'])?.['room']).toBe('activity');
});
// Catches: an action of the search’s menu that does another thing by hand than by keyboard.
it('the desk: what “Actions” lists does by hand what Enter does', async () => {
  await show(desktop(plugOf()));
  const wrong: string[] = [],
    listed = (): HTMLElement[] => [...modal()!.querySelectorAll<HTMLElement>('.k-act')];
  let n = 0;
  for (const i of [0, 1, 2]) {
    const ends: string[] = [];
    let says = '';
    for (const how of ['press', 'key']) {
      const field = await ask('desk', 'eth');
      await press(button(/^Actions/, modal()!));
      if (!listed()[i] || listed()[i]!.title) break;
      says = wordsOf(listed()[i]!);
      opened.length = calls.length = 0;
      if (how === 'press') await press(listed()[i]!);
      else {
        for (let k = 0; k < i; k++) await key(field, 'ArrowDown');
        await key(field, 'Enter');
      }
      await settle();
      ends.push(`${JSON.stringify([...opened, ...calls])}|${wordsOf(modal() ?? document.createElement('b')).slice(0, 80)}`);
      await leaveSearch('desk');
    }
    await leaveSearch('desk');
    if (ends.length) n++;
    if (ends[0] !== ends[1]) wrong.push(`“${says}”: ${ends.join(' / ')}`);
  }
  expect([wrong, n > 1]).toEqual([[], true]);
});
// Catches: the other one of two coins that opens the first, or nothing; the phone has no key for it.
it('the phone: of two coins each opens its own page', async () => {
  const way = wayBack();
  await show(PRODUCTS.find(([x]) => x === 'phone')![1](plugOf()));
  await ask('phone', 'btc or eth?');
  await press(here('[data-other]')[0]!);
  await settle();
  expect(way.steps[way.at]!.url).toBe('/coin/ETH');
});
// Catches: a button with a key written on it that does something else than that key, or nothing; the search has several, and the hand and the keyboard each go their own way.
it('the desk: what the search writes on a button is the key that does the same', async () => {
  await show(desktop(plugOf()));
  const now = (field: HTMLInputElement): string =>
      `${field.isConnected ? field.value : 'gone'}|${wordsOf(modal() ?? document.createElement('b'))}|${modal()?.querySelector('[role=option][aria-selected=true]')?.id.replace(/^.*_/, '')}`,
    wrong: string[] = [];
  let met2 = 0;
  for (const words of ['what if everything falls 10%', 'what if btc falls 5%', 'what if eth falls 5%'])
    for (const [face, k] of [
      ['Tab', 'Tab'],
      ['↓', 'ArrowDown'],
    ] as const) {
      const at = (): HTMLElement | undefined =>
        [...modal()!.querySelectorAll<HTMLElement>('button')].find((b) => b.querySelector('kbd')?.textContent === face);
      const ends: string[] = [];
      for (const how of ['press', 'key']) {
        await ask('desk', 'x');
        const field = await ask('desk', words),
          b = at(),
          was = now(field);
        if (b) {
          if (how === 'press') await press(b);
          else await key(field, k);
          await settle();
          ends.push(now(field) === was ? `${how} does nothing` : now(field));
        }
        await leaveSearch('desk');
      }
      if (!ends.length) continue;
      met2++;
      if (ends[0] !== ends[1] || ends[0]!.endsWith(' does nothing'))
        wrong.push(`“${words}” and ${face}: ${ends.map((x) => x.slice(-160)).join(' / ')}`);
    }
  expect([wrong, met2 > 1]).toEqual([[], true]);
});
// Catches: an order that was begun and can’t be begun anew, or a press beside the name of a row that opens another row’s market; both stand only where something was left or is read.
it('the desk: “Start again” empties an order that was left, and a press on a row is a press on its name', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const size = (): HTMLInputElement =>
      here('form.orderForm input[inputmode=decimal]').find((x) =>
        /size|amount/i.test(wordsOf(x.closest('.field, div')!) + x.getAttribute('aria-label')),
      ) as HTMLInputElement,
    was = size().value;
  await typeIn(size(), '50');
  await settle();
  const names = (): HTMLElement[] => here('.ledger tbody tr').filter((x) => x.querySelector('td:first-child button'));
  opened.length = 0;
  const row = names().find((x) => firstCoin(wordsOf(x)) === 'BTC')!;
  await press(row.querySelector<HTMLElement>('td:last-child') ?? row);
  await settle();
  expect((opened as Dest[]).findLast((d) => d?.market)?.market).toBe('BTC-PERP');
  await press(here('.backTo')[0]!);
  await settle();
  expect(size().value).toBe('50');
  await press(button('Start again', box.querySelector('.keptDraft')!));
  await settle();
  expect([size().value, here('.keptDraft').length]).toEqual([was, 0]);
});
// Catches: a stop of the table beside the ticket that isn’t the one the ticket takes; the table stands there only once the ticket has a stop.
it('the desk: a stop that is taken from the table is the stop of the ticket', async () => {
  boxesFull = true;
  await show(desktop(newcomer(studied(plugOf()))));
  const field = (): HTMLInputElement => box.querySelector<HTMLInputElement>('.exitFields input:not([type=checkbox])')!,
    uses = (): HTMLElement[] => here('button[aria-label^="Use stop "]');
  await typeIn(
    here('form.orderForm input[inputmode=decimal]').find((x) =>
      /size|amount/i.test(wordsOf(x.closest('.field, div')!) + x.getAttribute('aria-label')),
    ) as HTMLInputElement,
    '50',
  );
  if (!field()) await press(here('.exitFields input[type=checkbox]')[0]!);
  await typeIn(field(), '2900');
  await press(button('Compare stops'));
  await settle();
  expect(uses().length).toBeGreaterThan(2);
  const wrong: string[] = [];
  for (const n of [0, 1, uses().length - 1]) {
    const says = uses()[n]!.getAttribute('aria-label')!.slice(9);
    await press(uses()[n]!);
    await settle();
    const on = uses()
      .filter((x) => /Chosen/.test(wordsOf(x)))
      .map((x) => x.getAttribute('aria-label')!.slice(9));
    if (Number(field().value) !== Number(says) || on.join() !== says)
      wrong.push(`${says} was taken, and the ticket has ${field().value}, the table ${on.join()}`);
  }
  expect(wrong).toEqual([]);
});
// Catches: a file with markets that brings nothing or other markets; no button opens it.
it('the desk: a list that is read from a file has the markets of that file', async () => {
  await show(desk(<Lists daily={plugOf().daily!} />, plugOf()));
  const field = box.querySelector<HTMLInputElement>('input[type=file]')!;
  calls.length = 0;
  Object.defineProperty(field, 'files', { configurable: true, value: [{ size: 20, text: async () => 'SOL-PERP\nDOGE-PERP' }] });
  await act(async () => void field.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
  expect(calls.join()).toMatch(/SOL-PERP.*DOGE-PERP/);
});
// Catches: a link that isn’t copied where the phone can share it, too; that button stands only there.
it('the phone: a trade can be copied as a link where it can be shared', async () => {
  Object.defineProperty(navigator, 'share', { configurable: true, value: async () => undefined });
  const copied = vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(async (x) => void calls.push(`copy ${x}`));
  await show(mac(sheet({ k: 'share', market: 'ETH-PERP' }), plugOf()));
  calls.length = 0;
  await press(button('Copy link'));
  await settle();
  expect([calls.join(), wordsOf(box)]).toEqual([
    expect.stringContaining('https://trade.example/ETH-PERP'),
    expect.stringContaining('Copied'),
  ]);
  copied.mockRestore();
  delete (navigator as { share?: unknown }).share;
});
// Catches: a button of Money that only stands there on a wide screen, for the wrong year or none; every other screen here is a narrow one.
it('the Mac: on a wide screen each year gives its own file', async () => {
  const happy = Reflect.get(window, 'happyDOM') as { setViewport(of: { width: number; height: number }): void };
  happy.setViewport({ width: 5120, height: 1440 });
  try {
    await show(mac(<MoneyRoom trail={[]} {...way0} />, plugOf()));
    const files = (): HTMLElement[] => here('button').filter((b) => /^(Download tax report|No file here)$/.test(wordsOf(b)));
    opened.length = 0;
    for (const n of files().keys()) await press(files()[n]!);
    await settle();
    expect((opened as Dest[]).map((d) => d['id'])).toEqual(['2026', '2025']);
  } finally {
    happy.setViewport({ width: 1024, height: 768 });
  }
});
// Catches: a payment by name that can’t go back to it after “To an address”; only who has a name here meets both.
it('the Mac: from a payment to an address “Pay by name” leads back', async () => {
  await show(mac(<MoneyRoom trail={[{ k: 'people' }]} {...way0} />, named_(plugOf())));
  const has = (): boolean => here('button').some((b) => /^Pay by name$/.test(wordsOf(b)));
  if (!has()) await press(button(/To an address/));
  const there = has();
  await press(button('Pay by name'));
  await settle();
  expect([there, has()]).toEqual([true, false]);
});
// Catches: “Set it again” on a receipt whose trade has nothing under it that asks for another price or market, or “Keep open” that asks anyway; it stands on no other receipt.
it('the desk: a trade that was left without its stop gets the one it asked for', async () => {
  const sealed = {
    id: 'r1',
    draft: { ...TAKEN, market: 'SOL-PERP', side: 'long', stop: '140' },
    preview: { ...plugOf().preview(TAKEN as Draft), effect: 'opens' },
    words: '',
    until: NOW,
  };
  for (const [says, asks] of [
    [/ again\b/, [['protect', 'SOL-PERP', 140]]],
    [/^Keep open/, []],
  ] as const) {
    let shut = 0;
    await show(<b />);
    await show(
      desk(
        <Whose>
          <PastReceipt
            kept={{ at: NOW - HOUR, out: accepted({ filled: '2', left: { side: 'long', size: '2' } }), sealed } as never}
            close={() => void shut++}
          />
        </Whose>,
        naked(plugOf()),
      ),
    );
    opened.length = 0;
    await press(button(says));
    await settle();
    const got = (opened as Dest[]).map((d) => (d['draft'] ?? d) as { do?: string; market?: string; stop?: string });
    expect([String(says), shut, got.map((d) => [d.do, d.market, Number(d.stop)])]).toEqual([String(says), 1, asks]);
  }
});
// Catches: a stop that somebody else’s trade offers at another distance than it says.
it('the desk: a trade that came as a link gets the stop its button names', async () => {
  await show(
    desk(<TheirTrade raw={`ETH-PERP,long,2,3000,${NOW - HOUR},,3600,3000`} />, {
      ...plugOf(),
      mode: 'practice',
      shared: undefined,
    } as never),
  );
  await press(button('2%'));
  await settle();
  expect([...document.querySelectorAll('input')].map((x) => Number(x.value))).toContain(2940);
});
// Catches: an amount kept apart that stays after it was given up, and a key of the desk that no longer brings the last words back; neither has a button that shows it everywhere.
it('what is kept apart can be given up, and the desk’s key brings the search back', async () => {
  for (const page of [<MoneyRoom key="m" trail={[]} {...way0} />, <PhoneMoney key="p" />]) {
    await show(mac(page, switched(worried(plugOf()))));
    const change = button(/^Change$/),
      form = change.closest('section')!;
    await press(change);
    calls.length = 0;
    await press([...form.querySelectorAll<HTMLElement>('form button')].at(-1)!);
    expect(calls).toEqual(['safe off']);
  }
  await show(desktop(plugOf()));
  await key(document.body, '.', { ctrlKey: true });
  await settle();
  expect(modal()?.querySelector('input[role=combobox]')).toBeTruthy();
});
// Catches: a distance under the stop or the target that writes nothing, the same as its neighbour or into the other field; they stand there only while the field has the keyboard.
it('the desk: each distance under a field writes its own price there', async () => {
  await show(desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, plugOf()));
  const wrote: string[][] = [];
  for (const i of [...box.querySelectorAll('.exitFields > div')].keys()) {
    const f = (): HTMLInputElement | null =>
      box.querySelectorAll('.exitFields > div')[i]?.querySelector('input:not([type=checkbox])') ?? null;
    if (!f()) continue;
    await act(async () => f()!.focus());
    const all = new Set<string>();
    for (const n of here('.exitChips button').keys()) {
      await press(here('.exitChips button')[n]!);
      all.add(f()!.value);
    }
    wrote.push([...all]);
  }
  // One, two, three and five percent from the price of now.
  expect(wrote).toEqual([['3030', '3060', '3090', '3150']]);
});
// Catches: a line between two places that opens another move, and a day of the line of days that opens nothing; none of them is a button.
it('the Mac: a press on a day of the line shows that day, and one on the way in or between two places opens it', async () => {
  await show(mac(<MoneyRoom trail={[]} {...way0} />, plugOf()));
  const led = new Map<string, string>();
  for (const x of box.querySelectorAll('path[data-route],.o-in[data-end=outside]')) {
    opened.length = 0;
    await act(async () => void x.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const d = opened.find((y) => y instanceof Object) as Dest | undefined;
    led.set(x.getAttribute('data-route') ?? 'outside', d ? `${d.k} ${String(d['from'] ?? '')} ${d.to ?? ''}` : '');
  }
  expect([...led].slice(0, 5)).toEqual([
    ['outside', 'add  '],
    ['wallet>trading', 'shift wallet trading'],
    ['trading>wallet', 'shift trading wallet'],
    ['outside>wallet', 'add  '],
    ['wallet>somebody', 'people  '],
  ]);
  await show(mac(<ActivityRoom trail={[]} {...way0} />, plugOf()));
  const was = box.textContent;
  await act(async () => box.querySelector<HTMLElement>('.a-course')!.click());
  await settle();
  expect(box.textContent).not.toBe(was);
});
it('the desk: what hurts, and the trade over the chart, open what they say', async () => {
  await show(desktop(plugOf()));
  await press(button('Trading account'));
  await settle();
  await press(button('What can hurt me?', modal()));
  await settle();
  const hurts = wordsOf(modal()!);
  await allShut();
  await press(here('.stripPos')[0]!);
  await settle();
  expect([hurts.slice(0, 17), /ETH/.test(modal() ? wordsOf(modal()!) : '')]).toEqual(['What can hurt me?', true]);
});
// Catches: “Sign in” and “Create an account” leading to each other’s page; both are the same call with one word more.
it('the desk of a visitor: “Sign in” and “Create an account” lead to their own page from every window', async () => {
  await show(desktop(visitor(plugOf())));
  const doors: string[] = [];
  for (const window of ['Trading account', 'What can hurt me?'])
    for (const words of ['Sign in', 'Create an account']) {
      await press(button(window));
      await settle();
      opened.length = 0;
      await press(button(words, modal()));
      doors.push(`${words}: ${JSON.stringify(opened)}`);
      await allShut();
    }
  expect(doors).toEqual(
    [...doors.keys()].map((i) => (i % 2 ? 'Create an account: [{"room":"door","part":"new"}]' : 'Sign in: [{"room":"door"}]')),
  );
});

// Catches: a word of the bar that leads to another room, or a Back that ends in the wrong one; every room is a valid address.
it.each(PRODUCTS)('%s: each word of the bar leads to its room, and Back to the one before', async (_name, draw) => {
  const way = wayBack();
  await show(draw(plugOf()));
  const bar = document.querySelector('[aria-label=Rooms]')!,
    rooms = [...bar.querySelectorAll('button')].map(word),
    on = (): string[] =>
      [...bar.querySelectorAll('button')]
        .filter((b) => b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-current') === 'page')
        .map(word),
    seen = new Map<string, string>(),
    page = (): string => inSight().replace(/\d/g, '');
  expect(rooms.length).toBeGreaterThan(3);
  const home = page();
  for (const r of rooms.slice(1)) {
    await press(button(r, bar));
    await settle();
    expect(on()).toEqual([r]);
    expect(way.steps[way.at]!.url).toBe('/' + r.toLowerCase());
    seen.set(r, page());
    await back();
    expect(on()).toEqual([rooms[0]]);
    expect(page()).toBe(home);
  }
  expect(new Set([home, ...seen.values()]).size).toBe(rooms.length);
});
// Catches: a page that stays after its cross, Escape, Back or a press beside it, or leaves an empty step in the way back; only whole products have that way.
it.each(PRODUCTS)('%s: what opens over a page goes with its cross, Escape and Back, and leaves no step behind', async (_name, draw) => {
  const way = wayBack();
  await show(draw(plugOf()));
  const wrong: string[] = [];
  // Each way of closing on a page or two.
  for (const [i, words] of ['What you own', 'Upcoming', 'Bitcoin', 'Add', 'Buy', 'Send'].entries())
    for (const how of [WAYS_OUT[i % 4]!]) {
      const b = [...box.querySelectorAll<HTMLElement>('button')].find(
        (x) => !isAway(x) && wordsOf(x).replace(/ /g, '').startsWith(words.replace(/ /g, '')),
      );
      if (!b) continue;
      const at = way.at;
      await press(b);
      await settle();
      const over = lies();
      if (!over) {
        wrong.push(`“${words}” opens nothing over the page`);
        break;
      }
      if (how === 'cross') await press([...over.querySelectorAll<HTMLElement>('button')].find((x) => wordsOf(x).startsWith('Close'))!);
      else if (how === 'Escape') await escape();
      else if (how === 'Back') await back();
      else {
        const veil = document.querySelector<HTMLElement>('.sh-veil.on');
        if (veil) await act(async () => veil.click());
        else await escape();
      }
      await settle();
      if (lies()) wrong.push(`${how} keeps “${words}”`);
      else if (way.at !== at) wrong.push(`${how} on “${words}” leaves a step in the way back`);
    }
  expect(wrong).toEqual([]);
});
// Catches: closing the upper page also closes the one under it, or shows another; the tests of one page never lay two over each other.
it.each(PRODUCTS)('%s: what opens over an open page goes alone, and what lay under it is as it was', async (_name, draw) => {
  const way = wayBack();
  await show(draw(plugOf()));
  const wrong: string[] = [];
  for (const [words, how] of [
    ['What you own', 'Escape'],
    ['Upcoming', 'Back'],
    ['Bitcoin', 'Escape'],
  ] as const) {
    const top = way.at,
      find = (inside: ParentNode, w: string): HTMLElement | undefined =>
        [...inside.querySelectorAll<HTMLElement>('button')].find(
          (x) => !isAway(x) && !wordsOf(x).startsWith('Close') && wordsOf(x).replace(/ /g, '').includes(w.replace(/ /g, '')),
        );
    await press(find(box, words)!);
    await settle();
    const page = lies()!,
      was = inSight(),
      at = way.at,
      inner = ['Long', 'stop loss', 'Ether', 'Send'].map((w) => find(page, w)).find(Boolean);
    if (!inner) {
      wrong.push(`nothing to open on “${words}”`);
      break;
    }
    await press(inner);
    await settle();
    if (way.at !== at + 1) wrong.push(`“${wordsOf(inner)}” on “${words}” is ${way.at - at} steps in the way back`);
    if (how === 'Escape') await escape();
    else await back();
    await settle();
    if (inSight() !== was || way.at !== at) wrong.push(`${how} on “${wordsOf(inner)}” doesn’t lead back to “${words}”`);
    while (way.at > top) await back();
    if (lies()) wrong.push(`“${words}” stays`);
  }
  expect(wrong).toEqual([]);
});
// Catches: a window of the desk that a key opens and Escape, its cross or the same key doesn’t close, or that keeps what is under it dead.
it('the desk: every window goes with its cross, Escape and the key that opened it, and what is under it can be used again', async () => {
  boxesFull = true;
  const wrong: string[] = [];
  await show(desktop(plugOf()));
  const dialog = (): Element | undefined => [...document.querySelectorAll('[role=dialog]:not([popover]),dialog')].at(-1),
    open: [string, () => Promise<unknown>, RegExp][] = [
      ['the key guide by “?”', () => key(document.body, '?'), /keys/i],
      ['the search by “/”', () => key(document.body, '/'), /search|command/i],
      ['the search by its button', () => press(button('Search')), /search|command/i],
      ['the search by its keys', () => key(document.body, 'k', { ctrlKey: true }), /search|command/i],
      ['the settings', () => press(button('Desk settings')), /settings/i],
      ['the key guide by its button', () => press(button('? Desk keys')), /Shortcuts/],
      ['the search by the name of the market', () => press(document.querySelector<HTMLElement>('.strip button')!), /search|command/i],
      [
        'the keys from their guide',
        async () => {
          await key(document.body, '?');
          await settle();
          await press(button(/^Change keys/, dialog()));
        },
        /Trading keys/i,
      ],
      ['the account', () => press(button('Trading account')), /account/i],
      ['what can hurt', () => press(button('What can hurt me?')), /hurt/i],
      ['the markets by their button', () => press(button('↑ ↓ Markets')), /^<dialog aria-label="Markets"/],
      ['the watchlists', () => press(button('Manage watchlists')), /watchlist/i],
      ['the exits of a trade', () => press(button(/Edit BTC exits/)), /BTC/],
      ['the look at an order', () => press(button(/^Close Click to review/)), /BTC|review/i],
      [
        'the trading keys',
        async () => {
          await press(button('Desk settings'));
          await settle();
          await press(button('Trading keys', dialog()));
        },
        /Enable trading keys/,
      ],
    ];
  for (const [i, [name, does, says]] of open.entries())
    for (const how of name.includes('“?”') ? ['Escape', 'again'] : [i % 2 ? 'cross' : 'Escape']) {
      await does();
      await settle();
      const over = dialog();
      if (!over || !says.test(over.outerHTML)) {
        wrong.push(`${name}: ${over ? `another window (${wordsOf(over).slice(0, 80)})` : 'nothing'} opens`);
        break;
      }
      if (how === 'Escape') await escape();
      else if (how === 'again') await does();
      else {
        const x = [...over.querySelectorAll<HTMLElement>('button')].find((b) => /^(Close|Dismiss|Esc)/.test(wordsOf(b)));
        if (!x) {
          await escape();
          await settle();
          continue;
        }
        await press(x);
      }
      await settle();
      if (dialog() || box.querySelector('.workArea[data-shut]')) {
        wrong.push(`${how} keeps ${name}`);
        await show(<b />);
        await show(desktop(plugOf()));
      }
    }
  expect(wrong).toEqual([]);
});

// Catches: the search opening another coin than the one that was typed, or a Back that doesn’t leave it; the search’s own tests read its rows and never press Enter in the whole product.
it.each(PRODUCTS)('%s: a coin typed in the search and Enter open that coin, and Back leaves it', async (_name, draw) => {
  wayBack();
  await show(draw(plugOf()));
  const wrong: string[] = [];
  const field = (): HTMLInputElement => here('input[role=combobox],input[aria-label="Search or say what to do"]')[0] as HTMLInputElement;
  // By its name or by its letters, by turns.
  for (const [i, [id, name]] of COINS.slice(1, 3).entries())
    for (const words of [i % 2 ? name : id.toLowerCase()]) {
      await typeIn(field(), words);
      await settle();
      await key(field(), 'Enter');
      await settle();
      const over = lies();
      if (!over || !new RegExp(`\\b${name}\\b`).test(wordsOf(over)))
        wrong.push(`“${words}” and Enter open ${over ? over.textContent!.slice(0, 60) : 'nothing'}`);
      await back();
      if (lies()) wrong.push(`Back keeps what “${words}” opened`);
    }
  expect(wrong).toEqual([]);
});
/** Each thing one sentence can offer, and where its button leads: on the Mac and the phone, and on the desk. Null: nowhere, it only goes away. */
const BARE: Draft = { do: 'protect', market: 'ETH-PERP', stop: '3100', target: 'keep' },
  AWAY = { do: 'move', asset: 'USDC', amount: '20', from: 'trading', to: 'wallet' } as const;
const PRESSES: [press: LinePress, home: object | null, desk: object | null][] = [
  [BARE, { k: 'exit', market: 'ETH-PERP', what: 'stop', at: '3100' }, { popup: { edit: { market: 'ETH-PERP' }, stop: '3100' } }],
  [HALF, { k: 'sure', draft: HALF }, { k: 'sure', draft: HALF }],
  [AWAY, { k: 'suremoney', draft: AWAY }, { room: 'money', part: 'safe:wallet:20' }],
  [
    { ...AWAY, from: 'wallet', to: 'trading' },
    { k: 'suremoney', draft: { from: 'wallet', to: 'trading' } },
    { room: 'money', part: 'move' },
  ],
  [
    { ...AWAY, amount: 'all' },
    { k: 'suremoney', draft: { amount: 'all' } },
    { room: 'money', part: 'withdraw' },
  ],
  [{ open: 'safe-money' }, { k: 'money' }, { room: 'money', part: 'safe' }],
  [{ open: 'money' }, { k: 'money' }, { room: 'money' }],
  [{ open: 'money', part: 'add' }, { k: 'add' }, { room: 'money', part: 'add' }],
  [
    { open: 'money', part: 'withdraw' },
    { k: 'shift', from: 'trading', to: 'wallet' },
    { room: 'money', part: 'withdraw' },
  ],
  [{ open: 'desk', market: 'SOL-PERP' }, { k: 'coin', id: 'SOL' }, { market: 'SOL-PERP' }],
  [
    { open: 'stop', market: 'ETH-PERP', at: '3200' },
    { k: 'exit', market: 'ETH-PERP', what: 'stop', at: '3200' },
    { popup: { edit: { market: 'ETH-PERP' }, stop: '3200' } },
  ],
  [{ open: 'stop', market: 'SOL-PERP' }, { k: 'exit', market: 'SOL-PERP', what: 'stop' }, { market: 'SOL-PERP' }],
  [{ open: 'walk' }, { k: 'leave' }, { popup: 'leave' }],
  [{ open: 'dismiss' }, null, null],
];
/** Whether everything that is asked for is there. */
const holdsAll = (is: unknown, asked: unknown): boolean =>
  asked instanceof Object
    ? is instanceof Object && Object.entries(asked).every(([k, v]) => holdsAll((is as Record<string, unknown>)[k], v))
    : is === asked;
const SPEAKERS: [string, Draw, () => string][] = [
  ['Mac', (p) => mac(<GlassHome dock={null} under={false} />, p), () => '.one-line-pane'],
  ['phone', (p) => mac(<PhoneHome under={false} />, p), () => '.one-line-pane'],
  ['desk above its trades', (p) => desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, p), () => '.after'],
  ['desk ticket', (p) => desk(<>{parts.filter((x) => x.kind === 'ticket').map(boxed)}</>, p), () => '.orderAction'],
];
// Catches: the button of a one-sentence card that leads to another room, trade or price than the sentence is about, or a “Later” that doesn’t send it away; each product has its own code for the same fourteen presses.
it.each(SPEAKERS)('%s: the one sentence leads where its button says, and “Later” sends it away', async (name, draw, where) => {
  const plug = switched(teller(plugOf())),
    wrong: string[] = [],
    onDesk = name.startsWith('desk'),
    moment = name === 'desk ticket' ? 'before' : 'leave';
  let n = 0;
  const hit = async (w: string | RegExp): Promise<void> => {
      const b = says(w);
      if (b) await press(b);
      else wrong.push(`no “${w}” after ${JSON.stringify([...opened, ...calls])}: ${here(`${where()} button`).map(wordsOf).join(' | ')}`);
    },
    speak = (press: LinePress, more: Partial<OneLine> = {}): Promise<void> =>
      act(async () => spoken.set(known(told(press, `Sentence ${++n}.`, `Do ${n}`, moment, { id: `s${n}`, ...more })))),
    says = (w: string | RegExp): HTMLElement | undefined =>
      here(`${where()} button`).find((b) => (typeof w === 'string' ? wordsOf(b) === w : w.test(wordsOf(b))));
  await speak(null);
  await show(draw(plug));
  for (const [asked, home, desks] of PRESSES) {
    await speak(asked);
    await settle();
    opened.length = calls.length = 0;
    const b = says(`Do ${n}`);
    if (!b) {
      wrong.push(`nothing says ${JSON.stringify(asked)}: ${inSight().slice(0, 1500)}`);
      continue;
    }
    await press(b);
    met.lines++;
    const to = onDesk ? desks : home;
    if (to ? opened.length !== 1 || !holdsAll(opened[0], to) : opened.length || calls.join() !== `away s${n}`)
      wrong.push(`${JSON.stringify(asked)} leads to ${JSON.stringify([...opened, ...calls])}`);
  }
  // The day's limit: the Mac and the desk write it in the search, the phone asks once more.
  await speak({ open: 'day-limit', most: '40' });
  await settle();
  opened.length = calls.length = 0;
  await hit(`Do ${n}`);
  if (name === 'phone') {
    await hit(/^Cancel/);
    if (calls.length || !says(`Do ${n}`)) wrong.push('“Cancel” doesn’t lead back to the sentence');
    await hit(`Do ${n}`);
    await hit(/^Confirm\b/);
    if (calls[0] !== 'rest {"do":"rule","dayLoss":{"most":"40","hard":true}}' || calls[1] !== `away s${n}`)
      wrong.push(`the limit becomes ${calls.join()}`);
  } else if (!/day limit 40/.test(JSON.stringify(opened))) wrong.push(`the limit opens ${JSON.stringify(opened)}`);
  if (name === 'desk ticket') return expect(wrong).toEqual([]);
  // “Later” sends it away. Where a trade has no stop, they are then asked for a way to be told of it (`ui/alerts/tell-here.test.tsx` presses that).
  const asked: string[] = [],
    deaf = tellHere.hear((moment) => void asked.push(moment));
  await speak(BARE);
  await settle();
  opened.length = calls.length = 0;
  await hit(onDesk ? /^Esc\b/ : 'Later');
  if (calls.join() !== `later s${n}`) wrong.push(`“Later” does ${calls.join() || 'nothing'}`);
  deaf();
  if (onDesk) {
    if (says(`Do ${n}`)) wrong.push('“Later” keeps it');
    return expect(wrong).toEqual([]);
  }
  if (asked.join() !== 'danger') wrong.push(`“Later” on a trade without a stop asks for ${asked.join() || 'nothing'}`);
  expect(wrong).toEqual([]);
});
// Over the room with the least in it: the search is the same over each.
const SEARCHES: [string, (p: Plug) => JSX.Element][] = [
  ['Mac', (p) => <Glass plug={p} at={{ room: 'activity' }} leave={(v) => void opened.push(v)} href={address} />],
  ['phone', (p) => <Phone plug={p} at={{ room: 'activity' }} leave={(v) => void opened.push(v)} href={address} />],
  ['desk', desktop],
];
/** Questions about one's own account, and what can be done about each. */
const QUESTIONS = [
  'how did my last sol trade go?',
  'how did my btc trades go?',
  'what comes next?',
  'how did my week go?',
  'btc or eth?',
  'is my money safe?',
  'what did i pay in fees?',
  'eth',
];
// Catches: “How am I trading?” that asks something else or nothing; on a page alone nobody listens to it.
it.each([
  ['Mac', (p: Plug) => <Glass plug={p} at={{ room: 'activity' }} leave={(v) => void opened.push(v)} href={address} />],
  ['phone', (p: Plug) => <Phone plug={p} at={{ room: 'activity' }} leave={(v) => void opened.push(v)} href={address} />],
] as [string, Draw][])('%s: “How am I trading?” is asked in the search', async (_name, draw) => {
  wayBack();
  const plug = plugOf(),
    more = Array.from({ length: 6 }, (_, i) => trade(`d${i}`, 'BTC', i + 1, '5'));
  await show(
    draw({
      ...plug,
      trades: live(more),
      money: { ...plug.money!, trades: live(more) },
      reading: worried(plug).reading!,
      rest: { ...plug.rest!, asks: live([]) },
    }),
  );
  const b = here('button').find((x) => /^How am I trading\?$/.test(wordsOf(x)));
  expect(b).toBeDefined();
  await press(b!);
  await settle();
  expect([...document.querySelectorAll('input')].map((x) => x.value)).toContain('How am I trading?');
});
// Catches: a press beside an open page that doesn't shut it, although the page says nothing.
it.each(PRODUCTS)('%s: a press beside an open page shuts it', async (_name, draw) => {
  wayBack();
  await show(draw(plugOf()));
  await press(here('button').find((x) => /^Add\b/.test(wordsOf(x)))!);
  await settle();
  const was = !!lies(),
    veil = [...document.querySelectorAll<HTMLElement>('.veil,.sh-veil')].at(-1)!;
  await act(async () => veil.click());
  await settle();
  await act(async () => void vi.advanceTimersByTime(600));
  expect([was, !!lies()]).toEqual([true, false]);
});
// Catches: an answer to a question whose buttons lead to another page than they name, or nowhere; the search's other laws take only its first button.
// The Mac and the phone share these answers.
it.each(SEARCHES.filter(([x]) => x !== 'Mac'))(
  '%s: each button under an answer leads somewhere, and to what it names',
  async (name, draw) => {
    wayBack();
    await show(draw(plugOf()));
    const wrong: string[] = [],
      seen = new Set<string>(),
      all = (): HTMLElement[] =>
        here(name === 'desk' ? '.inkAnswer button,.pricecard' : '.a-more button,.a-read button,.look-do button').filter(
          (x) => name !== 'desk' || modal()?.contains(x),
        );
    for (const words of QUESTIONS) {
      await ask(name, words);
      const under = all().map(wordsOf);
      // A span of the price that is chosen is chosen.
      for (let i = 0; i < (modal() ?? document).querySelectorAll('.inkAnswer [role=tab]').length; i++) {
        const tab = (): HTMLElement => (modal() ?? document).querySelectorAll<HTMLElement>('.inkAnswer [role=tab]')[i]!;
        await press(tab());
        if (chosenOf(tab()) !== 'true') wrong.push(`“${wordsOf(tab())}” under “${words}” isn’t chosen`);
      }
      for (let i = 0, at = true; i < Math.min(under.length, 7); i++) {
        if (seen.has(under[i]!)) continue;
        if (!at) await ask(name, words);
        at = false;
        const b = all()[i];
        if (!b) break;
        const says = wordsOf(b);
        seen.add(under[i]!).add(says);
        opened.length = 0;
        met.asked++;
        const did = await press(b);
        await settle();
        const over = wordsOf((name === 'desk' ? modal() : lies()) ?? document.createElement('b')),
          to = LEADS.find(([w]) => w.test(says)),
          coin = firstCoin(says);
        if (!did && !opened.length) wrong.push(`“${says}” under “${words}” does nothing`);
        if (to && !opened.length && !to[1].test(over)) wrong.push(`“${says}” under “${words}” opens “${over.slice(0, 80)}”`);
        for (const d of opened as Dest[]) {
          const mean = MEANS.find(([w]) => w.test(says));
          if (mean && !mean[1](d)) wrong.push(`“${says}” under “${words}” opens ${JSON.stringify(d)}`);
          if (/^Open\b/.test(says) && coin && d['room'] && !['coin', 'desk'].includes(d['room'] as string))
            wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
          if (d.market && coin && d.market.split('-')[0] !== coin) wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
          if (d['room'] && d.market && !['desk', 'coin'].includes(d['room'] as string))
            wrong.push(`“${says}” takes ${d.market} to ${String(d['room'])}`);
        }
        await leaveSearch(name);
      }
      await leaveSearch(name);
    }
    expect(wrong).toEqual([]);
  },
);
/** The search of each product, open and with these words in it. */
async function ask(name: string, words: string): Promise<HTMLInputElement> {
  if (name === 'desk' && !modal()) {
    await key(document.body, 'k', { ctrlKey: true });
    await settle();
  }
  const field =
    name === 'desk'
      ? modal()!.querySelector<HTMLInputElement>('input[role=combobox]')!
      : (here('input[aria-label="Search or say what to do"]')[0] as HTMLInputElement);
  await typeIn(field, words);
  await settle();
  // Whoever hears the page is told that the list is there.
  const list = !!document.querySelector('[role=listbox] [role=option]');
  if (words === 'btc' && name !== 'desk') expect([words, field.getAttribute('aria-expanded')]).toEqual([words, String(list)]);
  return field;
}
/** Back to the page as it stood before the search. */
async function leaveSearch(name: string): Promise<void> {
  if (name === 'desk') await allShut();
  else {
    for (let n = 0; lies() && n < 9; n++) await back();
    await escape();
    await escape();
    act(() => (document.activeElement as HTMLElement).blur());
  }
  await settle();
}
/** Each asks for another coin than the one before, also when they are all said once more. */
const SAYS = ['close half', 'what if everything falls 10%', 'send 20 to grace', 'buy sol', 'btc', 'swap'];
// Catches: an answer of the search whose own button does nothing or something else than Enter; the search has both, and each its own way.
it.each(SEARCHES)('%s: the button of an answer does what Enter does', async (name, draw) => {
  wayBack();
  await show(draw(plugOf()));
  const over = (): string => wordsOf((name === 'desk' ? modal() : lies()) ?? document.createElement('b')),
    line = (): string => `${JSON.stringify(opened)}|${name === 'desk' ? '' : inSight()}|${over()}|${field.value}`,
    ways: string[] = [];
  let field: HTMLInputElement;
  const ends = new Map<string, string>();
  for (const how of ['Enter', 'button'])
    for (const words of SAYS) {
      opened.length = 0;
      field = await ask(name, words);
      const b =
        here('.main-do,.ans-go')[0] ?? here('.commandFoot button').find((x) => /\bEnter$/.test(wordsOf(x)) && !/Ctrl/.test(wordsOf(x)));
      // The phone answers some of them without one.
      if (!b) continue;
      met.answers++;
      const was = line();
      if (how === 'Enter') await key(field, 'Enter');
      else await press(b);
      await settle();
      const now = line();
      if (now === was) ways.push(`${how} on “${words}” does nothing`);
      if (how === 'Enter') ends.set(words, now);
      else if (ends.get(words) !== now) ways.push(`“${words}”: Enter ${ends.get(words)?.slice(-160)} and its button ${now.slice(-160)}`);
      await leaveSearch(name);
    }
  expect(ways).toEqual([]);
});
// Catches: a microphone that doesn’t start, doesn’t stop or goes on after something was typed, and a language that stays; no other test here has a browser that hears.
it.each(SEARCHES.filter(([x]) => x !== 'phone'))(
  '%s: speaking starts and stops with its button, in the language that stands there',
  async (name, draw) => {
    const heard: string[] = [];
    vi.stubGlobal(
      'SpeechRecognition',
      class {
        static available = async (): Promise<string> => 'available';
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        lang = '';
        get processLocally(): boolean {
          return true;
        }
        set processLocally(_: boolean) {}
        start(): void {
          heard.push(`start ${this.lang}`);
          this.onstart?.();
        }
        stop(): void {
          heard.push('stop');
          this.onend?.();
        }
        abort(): void {
          heard.push('stop');
        }
      },
    );
    wayBack();
    await show(draw(plugOf()));
    const field = await ask(name, 'b'),
      mic = (): HTMLElement => button(/Speak a trade/),
      on = (): boolean => mic().getAttribute('aria-pressed') === 'true',
      did: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      await press(mic());
      // What hears is fetched at the first press.
      for (let turns = 0; turns < 50 && !heard.length; turns++) await act(waits.turn);
      await settle();
      did.push(on());
    }
    // The Mac offers it while the search is open.
    if (name === 'Mac') await ask(name, 'e');
    const tongue = (): HTMLElement =>
        box.querySelector<HTMLElement>('.voiceLang,.voice-lang') ?? document.querySelector<HTMLElement>('.voiceLang')!,
      was = wordsOf(tongue());
    await press(tongue());
    await settle();
    did.push(wordsOf(tongue()) !== was);
    if (!on()) await press(mic());
    await settle();
    did.push(on());
    await typeIn(field, 'btc');
    await settle();
    did.push(on());
    expect([name, did, heard.map((x) => x.split(' ')[0]), new Set(heard.filter((x) => x.startsWith('start'))).size]).toEqual([
      name,
      [true, false, true, true, false],
      ['start', 'stop', 'start', 'stop'],
      2,
    ]);
  },
);
// Catches: a question between two coins whose Enter opens nothing, or a way back from the coin to that question that Escape doesn’t take.
it('the desk: of two coins Enter opens the first, and Escape leads back to the question', async () => {
  await show(desktop(plugOf()));
  const field = await ask('desk', 'btc or eth?');
  opened.length = 0;
  await key(field, 'Enter');
  await settle();
  const to = (opened as Dest[]).findLast((d) => d?.market)?.market,
    offers = here('[data-goes=comparison]').map(wordsOf).join();
  await press(here('[data-goes=comparison]')[0]!);
  await settle();
  expect(modal()?.querySelector('input')?.value).toBe('btc or eth?');
  await key(modal()!.querySelector('input')!, 'Enter');
  await settle();
  await key(document.body, 'Escape');
  await settle();
  expect([to, /Back to .* and /.test(offers), modal()?.querySelector('input')?.value]).toEqual(['BTC-PERP', true, 'btc or eth?']);
});
// Catches: a recorded hour that Escape doesn’t end, or that can’t be asked for again after it didn’t come.
it('the desk: Escape leads from the recorded hour back to now, and one that didn’t come is asked for again', async () => {
  const at = location.href,
    on = (): boolean => new URLSearchParams(location.search).has('recorded'),
    go = async (whose: (p: Plug) => Plug, id: string): Promise<void> => {
      history.replaceState(null, '', '/trade/futures');
      askAgain();
      calls.length = 0;
      await show(<b />);
      await show(desktop(whose(plugOf())));
      await act(async () => takeOver(id));
      // Alone in this tab: the way back is the address itself.
      history.replaceState(null, '', location.href);
      for (let n = 0; n < 200 && !box.querySelector('.otherTime,.timeWaits button.primary'); n++) await act(waits.turn);
      await settle();
    };
  // Without movement one desk takes the other’s place at once.
  vi.stubGlobal('matchMedia', (of: string) => ({
    matches: of.includes('reduced-motion'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  await go(recorded, FIRST);
  const stood = [on(), !!box.querySelector('.otherTime')];
  await key(document.body, 'Escape');
  await settle();
  expect([stood, on(), !!box.querySelector('.otherTime')]).toEqual([[true, true], false, false]);
  await go(unrecorded, 'another');
  await press(button('Try again'));
  await press(button('Back to live'));
  expect([calls, on(), here('.timeWaits').length]).toEqual([['asked', 'asked'], false, 0]);
  history.replaceState(null, '', at);
});
// Catches: a “Back” of the search that keeps the question, and a search that stays closed under what is typed after Escape; each search has its own.
it.each(SEARCHES)('%s: the search goes one step back, and opens again under what is typed', async (name, draw) => {
  wayBack();
  await show(draw(plugOf()));
  const over = (): string => wordsOf((name === 'desk' ? modal() : (lies() ?? box.querySelector('.found'))) ?? document.createElement('b'));
  if (name === 'desk')
    for (const how of ['Back', 'Escape']) {
      const field = await ask(name, 'remove alert'),
        was = over();
      await key(field, 'Enter');
      await settle();
      const asks = over();
      if (how === 'Back') await press(here('button').find((b) => /^Back\b/.test(wordsOf(b)))!);
      else await escape();
      await settle();
      expect([how, asks !== was, over()]).toEqual([how, true, was]);
      await leaveSearch(name);
    }
  if (name !== 'desk') {
    const field = await ask(name, 'btc'),
      was = over();
    await escape();
    await escape();
    await settle();
    act(() => field.focus());
    await typeIn(field, 'btc');
    await settle();
    expect(over()).toBe(was);
    if (name !== 'Mac') return;
    // The key that leads to the search isn’t written into it.
    await leaveSearch(name);
    expect([await key(document.body, '/'), document.activeElement === field]).toEqual([false, true]);
  }
});
// Catches: arrows in the search that go the wrong way or stand still, and an Enter that takes another line than the lit one; the other laws of the search only take its first answer.
it.each(SEARCHES)('%s: the arrows walk through what the search found, and Enter takes the line that is lit', async (name, draw) => {
  wayBack();
  await show(draw(plugOf()));
  const lines = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role=listbox] [role=option]')],
    lit = (): number => lines().findIndex((x) => x.getAttribute('aria-selected') === 'true'),
    // On the phone the best line stands lowest.
    [on, up] = name === 'phone' ? ['ArrowUp', 'ArrowDown'] : ['ArrowDown', 'ArrowUp'],
    field = await ask(name, 'sol'),
    first = lit(),
    went: number[] = [];
  expect([name, lines().length > 2, first >= 0]).toEqual([name, true, true]);
  for (const k of [on, on, up, up, on]) {
    await key(field, k);
    went.push(Math.abs(lit() - first));
  }
  expect([name, ...went]).toEqual([name, 1, 2, 1, 0, 1]);
  const says = wordsOf(lines()[lit()]!);
  opened.length = 0;
  await key(field, 'Enter');
  await settle();
  const byKey = `${JSON.stringify(opened)}${name === 'desk' ? '' : inSight()}`;
  await leaveSearch(name);
  // Anew, or the desk stands on that market already.
  if (name === 'desk') {
    await show(<b />);
    await show(draw(plugOf()));
  }
  await ask(name, 'sol');
  opened.length = 0;
  const row = lines().find((x) => wordsOf(x) === says)!;
  if (name === 'desk') await act(async () => row.click());
  else await press(row);
  await settle();
  expect(`${JSON.stringify(opened)}${name === 'desk' ? '' : inSight()}`).toBe(byKey);
});
// Catches: a smaller size that is offered and not taken once another amount stands in the field; it is chosen from the first picture on, so the other laws find nothing to change.
it.each(SCREENS.filter(([x]) => /^(desk|phone).*after money left$/.test(x)))(
  '%s: the smaller size comes back into the field after another was typed',
  async (_name, _of, draw) => {
    await show(draw(plugOf()));
    const pick = (): HTMLElement => here('button').find((x) => wordsOf(x).endsWith('smaller size'))!,
      field = here('input')[0] as HTMLInputElement;
    await typeIn(field, '7');
    expect(chosenOf(pick())).toBe('false');
    await press(pick());
    expect([chosenOf(pick()), pick().getAttribute('aria-label')!.replace(/\D/g, '')]).toEqual(['true', field.value.replace(/\D/g, '')]);
  },
);
// Catches: a stop that is picked up by its key and doesn't go with the arrows, isn't let go by Escape or Tab, or whose Enter reviews nothing; only the keyboard gets there.
it('the desk: a stop is picked up with S, goes with the arrows, and Escape, Tab and Enter do what they say', async () => {
  await show(
    desk(
      <>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>,
      but((p) => ({ preview: (d: Draft) => ({ ...p.preview(d), ifStop: '-7', filled: { ifStop: '-7', ifTarget: '9' } }) as never }))(
        plugOf(),
      ),
    ),
  );
  const row = (): HTMLElement => document.querySelector<HTMLElement>('tr[data-market="BTC-PERP"]')!,
    at = (): number | null => {
      const x = document.querySelector('.stopResult b')?.textContent.replace(/[^\d.]/g, '');
      return x ? Number(x) : null;
    },
    does = async (k: string): Promise<number | null> => {
      await act(async () => row().focus());
      await key(row(), k);
      await settle();
      return at();
    };
  const from = await does('s'),
    up = await does('ArrowUp'),
    same = await does('ArrowDown'),
    down = await does('ArrowDown'),
    right = await does('ArrowRight'),
    left = await does('ArrowLeft');
  expect([from !== null, up! > from!, same === from, down! < from!, right === from, left === down]).toEqual([
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
  expect(await does('Escape')).toBeNull();
  expect(await does('s')).toBe(from);
  expect(await does('Tab')).toBeNull();
  await does('s');
  await does('ArrowUp');
  await does('Enter');
  expect([at(), (opened.at(-1) as Dest | undefined)?.draft?.market]).toEqual([null, 'BTC-PERP']);
});
// Catches: a box that hangs on the hand after Escape and is dropped somewhere all the same.
it('the desk: a box that is dragged goes back with Escape', async () => {
  boxesFull = true;
  await show(desktop(plugOf()));
  const tab = here('[data-box] [role=tab]')[0]!,
    drag = (): boolean => !!document.querySelector('[data-drag]'),
    hand = (k: string, x: number): Promise<unknown> =>
      act(async () =>
        tab.dispatchEvent(
          new PointerEvent(k, {
            clientX: x,
            clientY: x,
            button: 0,
            buttons: 1,
            isPrimary: true,
            pointerId: 1,
            pointerType: 'mouse',
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
  await hand('pointerdown', 10);
  await hand('pointermove', 300);
  const held = drag();
  await key(document.body, 'Escape');
  expect([held, drag()]).toEqual([true, false]);
  await hand('pointerup', 300);
});
// Catches: a press beside the words of a row that leads elsewhere than its first button, or nowhere; the other laws press only buttons.
it.each([
  ['of one’s own', (p: Plug) => p],
  ['of a visitor', (p: Plug) => ranged(visitor(p))],
] as [string, (p: Plug) => Plug][])(
  'the desk: a press anywhere on a row %s does what the first button of the row does',
  async (_name, whose) => {
    const wrong: string[] = [];
    let rows = 0;
    for (const kind of ['history', 'funding', 'exposure', 'orders', 'positions', 'markets', 'watchlist', 'scanner']) {
      await show(<b />);
      await show(desk(<>{parts.filter((x) => x.kind === kind).map(boxed)}</>, whose(plugOf())));
      const tabs = here('[role=tab]').length;
      for (let i = 0; i < Math.max(1, tabs); i++) {
        const tab = here('[role=tab]')[i];
        if (tab) await press(tab);
        await settle();
        for (const box of here('table')) {
          const row = box.querySelector('tbody tr'),
            first = row?.querySelector<HTMLElement>('td:first-child button'),
            cell = [...(row?.querySelectorAll('td') ?? [])].filter((x) => !x.querySelector('button,input,a,select')).at(-1);
          if (!first || !cell) continue;
          opened.length = 0;
          const did = await changes(() => act(async () => first.click())),
            by = JSON.stringify(opened),
            of = firstCoin(wordsOf(row!));
          for (const d of opened as Dest[])
            if (d.market && of && d.market.split('-')[0] !== of) wrong.push(`${kind}: “${wordsOf(row!).slice(0, 60)}” opens ${by}`);
          for (const d of opened as Dest[])
            if (d.market && d['room'] && d['room'] !== 'desk') wrong.push(`${kind}: “${wordsOf(row!).slice(0, 60)}” opens ${by}`);
          // The desk stands on ETH already.
          if (!did && by === '[]' && of && of !== 'ETH') wrong.push(`${kind}: “${wordsOf(first)}” does nothing`);
          opened.length = 0;
          if (!cell.isConnected) continue;
          if (by === '[]') {
            // One that only chooses is chosen by its row as well, where the row takes a press at all.
            let takes: Element | null = cell,
              by = 0;
            const own = (x: Element): boolean => Object.entries(x).some(([k, v]) => k.startsWith('__reactProps') && 'onClick' in Object(v));
            while (takes && !own(takes)) takes = takes.parentElement;
            if (!takes) continue;
            first.addEventListener('click', () => void by++);
            await act(async () => void cell.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
            if (by !== 1) wrong.push(`${kind}: “${wordsOf(row!).slice(0, 60)}” isn’t chosen by its row`);
            continue;
          }
          await act(async () => void cell.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
          rows++;
          if (JSON.stringify(opened) !== by)
            wrong.push(`${kind}: “${wordsOf(row!).slice(0, 60)}” opens ${JSON.stringify(opened)} and its button ${by}`);
        }
      }
    }
    expect([wrong, rows > 0]).toEqual([[], true]);
  },
);
// Catches: an offer that says “Tab” and that Tab doesn’t take; everything else presses it.
it('the desk: Tab takes the usual stop that a trade offers, as a press does', async () => {
  const did: string[] = [];
  for (const how of ['press', 'Tab']) {
    const plug = but((p) => ({
      usualStop: live('0.02'),
      preview: (d: Draft) => ({ ...p.preview(d), ifStop: '-7', ownIfStop: '-7' }) as never,
    }))(plugOf());
    await show(<b />);
    await show(desk(<>{parts.filter((x) => x.kind === 'positions').map(boxed)}</>, plug));
    const row = here('tr[data-market="BTC-PERP"]')[0]!,
      offer = here('.offer').find((x) => row.contains(x) || row.nextElementSibling?.contains(x))!;
    expect(wordsOf(offer)).toMatch(/Tab/);
    opened.length = 0;
    if (how === 'press') await press(offer);
    else {
      await act(async () => row.focus());
      await key(row, 'Tab');
    }
    did.push(JSON.stringify(opened));
  }
  expect([did[0] !== '[]', did[1]]).toEqual([true, did[0]]);
});
const OFFERS = ['quick', 'idea', 'fline', 'commandFoot', 'inksearch', 'inkbody', 'a-none', 'fr', 'clear', 'look-do', 'a-more'];
/** What a word of the search leads to, as the page that opens calls itself. */
const LEADS: [RegExp, RegExp][] = [
  [/^Add\b/, /add money|bring/i],
  [/^Send\b/, /send|who/i],
  [/^Withdraw\b/, /wallet|withdraw/i],
  [/^Buy a coin$|^Buy( Enter)?$/, /buy/i],
  [/^Long\b/, /long/i],
  [/^Short\b/, /short/i],
  [/^Alert\b/, /alert|tell me/i],
];
// Catches: a word of the search that opens another page than it names, an offered sentence that is not the one that gets asked, or a “Clear” that leaves something; only the first answer has Enter.
it.each(SEARCHES)('%s: whatever the search offers does what it is called', async (name, draw) => {
  wayBack();
  await show(draw(plugOf()));
  const wrong: string[] = [];
  // A press beside the phone’s search leaves it.
  if (name === 'phone') {
    await ask(name, 'btc');
    await act(async () => box.querySelector<HTMLElement>('.found-veil')!.click());
    await settle();
    if (box.querySelector('.found-veil.on')) wrong.push('a press beside the search keeps it');
  }
  const where = (): Element => (name === 'desk' ? modal()! : box),
    offers = (): HTMLElement[] =>
      [...where().getElementsByTagName('button')].filter((x) => {
        for (let el: Element | null = x, i = 0; el && i < 4; el = el.parentElement, i++)
          if (OFFERS.some((c) => el!.classList.contains(c))) return !isAway(x);
        return false;
      });
  const done = new Map<string, number>();
  for (const words of ['', 'btc', 'nothing of this name', 'how did my btc trades go?']) {
    const led = new Map<string, string>();
    await ask(name, words);
    const rows = offers().map((b) => b.getAttribute('role') === 'option' || b.matches('.idea')),
      all = offers().map((b) => `${b.className} ${wordsOf(b)}`);
    for (const [i, what] of all.entries()) {
      // What was offered for other words too leads where it led.
      const kind = plainly(what),
        like = done.get(kind) ?? 0;
      if (done.has(what) || like > (rows[i] ? 1 : 0)) continue;
      done.set(what, 1).set(kind, like + 1);
      const field = await ask(name, words),
        b = offers()[i];
      if (!b) {
        wrong.push(`“${words}” offers less the second time`);
        break;
      }
      const says = wordsOf(b),
        line = b.closest('.a-none') ? says : (b.querySelector('b')?.textContent ?? '');
      opened.length = 0;
      if (!(await press(b)) && !opened.length) wrong.push(`“${says}” does nothing`);
      await settle();
      const over = `${field.value} ${wordsOf((name === 'desk' ? modal() : lies()) ?? document.createElement('b'))}`;
      if (b.matches('.idea') || (line === says && b.getAttribute('role') !== 'option')) {
        if (field.value !== line) wrong.push(`“${says}” asks “${field.value}”`);
      } else if (says.endsWith('Close search')) {
        if (modal()) wrong.push(`“${says}” keeps it open`);
      } else if (/^(Clear|.*Clear search)/.test(says)) {
        if (field.value) wrong.push(`“${says}” leaves “${field.value}”`);
      } else {
        const to = LEADS.find(([w]) => w.test(says));
        if (to && !to[1].test(over)) wrong.push(`“${says}” opens “${over.slice(0, 80)}”`);
        if (b.getAttribute('role') === 'option' && firstCoin(says)) {
          met.rows++;
          // Two lines, two pages; only an open trade stands on the page of its coin.
          if (led.has(over) && !/ (long|short) (?!.*closed)/.test(says)) wrong.push(`“${says}” and “${led.get(over)}” open the same`);
          led.set(over, says);
          const price = name === 'phone' && says.match(/\b5\d,000/)?.[0];
          if (firstCoin(over) !== firstCoin(says) || (price && !`${over} ${typed()}`.replace(/,/g, '').includes(price.replace(',', ''))))
            wrong.push(`“${says}” opens “${over.slice(0, 80)}”`);
        }
      }
      await leaveSearch(name);
    }
  }
  expect(wrong).toEqual([]);
});
// Catches: arrows that go the wrong way in time, or a moment, a move or a coin that is asked for and not taken over; all of them are valid moments.
it('the line through time: left is the past, right is “if”, and whatever is asked last is what it stands on', () => {
  const l = new Through();
  let told = 0;
  l.watch(() => told++);
  const says = (): string => (l.moment.is === 'then' ? 'past' : l.moment.is);
  for (const span of ['day', 'week', 'month', 'quarter', 'year'] as const)
    for (const far of [false, true]) {
      l.reach(span);
      l.now();
      l.step(-1, far);
      expect([says(), l.held]).toEqual(['past', true]);
      const t = (l.moment as { t: number }).t;
      expect(t).toBeLessThan(Date.now());
      l.step(-1, far);
      expect((l.moment as { t: number }).t).toBeLessThan(t);
      l.step(1, far);
      l.step(1, far);
      expect([says(), l.held]).toEqual(['now', false]);
      l.step(1, far);
      expect([says(), l.held]).toEqual(['if', true]);
      const move = (l.moment as { move: number }).move;
      l.step(1, far);
      expect((l.moment as { move: number }).move).toBeGreaterThan(move);
      l.now();
      expect([says(), l.held]).toEqual(['now', false]);
      // The past of one span is no place on another.
      l.put({ is: 'then', t: NOW - HOUR }, true);
      l.reach(span === 'day' ? 'week' : 'day');
      expect([says(), l.held, l.span]).toEqual(['now', false, span === 'day' ? 'week' : 'day']);
    }
  // Many steps lead slowly to the end of the scale and never over it, and back again.
  for (const way of [1, -1] as const) {
    let last = (l.now(), l.step(1, false), (l.moment as { move: number }).move);
    for (let i = 0; i < 25; i++) {
      l.step(way, false);
      const at = (l.moment as { move: number }).move;
      expect(Math.abs(at - last)).toBeLessThan(0.011);
      last = at;
    }
    expect(last).toBeCloseTo(way * 0.2, 6);
  }
  // Moved on without a word about the finger, it stays as it was: held or not.
  for (const held of [true, false]) {
    l.put({ is: 'if', move: 0.1 }, held);
    l.put({ is: 'if', move: 0.15 });
    expect(l.held).toBe(held);
  }
  // Held or let go at the same moment is told too.
  l.put({ is: 'if', move: 0.1 }, true);
  told = 0;
  l.put({ is: 'if', move: 0.1 }, false);
  expect([l.held, told]).toEqual([false, 1]);
  // A press on the line means the past left of now, now beside it, and “if” right of it: further left is longer ago, further right is more.
  for (const span of ['day', 'week', 'month', 'quarter', 'year'] as const) {
    expect(Math.round(spanOf(span).ms / 24 / HOUR)).toBe({ '1D': 1, '1W': 7, '1M': 30, '3M': 90, '1Y': 365 }[rangeOf(span)]);
    const places = Array.from({ length: 101 }, (_, i) => momentAt(i * 10, 600, 400, span)),
      kinds = places.map((m) => m.is).filter((k, i, all) => k !== all[i - 1]),
      times = places.flatMap((m) => (m.is === 'then' ? [m.t] : [])),
      moves = places.flatMap((m) => (m.is === 'if' ? [m.move] : []));
    expect(kinds).toEqual(['then', 'now', 'if']);
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
    expect(times[0]).toBe(Date.now() - spanOf(span).ms);
    expect(moves).toEqual([...moves].sort((a, b) => a - b));
    expect([moves[0], moves.at(-1)]).toEqual([-0.2, 0.2]);
  }
  // Another time, another move, another coin, typed or by hand, held or not: each is taken over and told once. The same again isn't.
  const asked = [
    { is: 'then', t: 1 },
    { is: 'then', t: 2 },
    { is: 'if', move: 0.1 },
    { is: 'if', move: 0.2 },
    { is: 'if', move: 0.2, only: assets[0]! },
    { is: 'if', move: 0.2, only: assets[1]! },
    { is: 'if', move: 0.2, only: assets[1]!, typed: true },
    { is: 'now' },
  ] as const;
  for (const held of [false, true])
    for (const m of asked) {
      told = 0;
      l.put(m, held);
      l.put({ ...m }, held);
      expect([l.moment, l.held, told]).toEqual([m, held, 1]);
    }
});

/** The desk has rooms where the others have pages, a list can offer the page or the form, and “Review” is one step of every form. */
const TWO =
  /^(Sign in|Set stop loss|Go on Enter|Send|Withdraw|Buy|Sell|Markets|Review( Enter| · .*)?)$|^… (▲ Long|▼ Short)|^… (… #|long [+−])|-PERP\b/;
// Catches: a button that opens another page, form, side or room than the same words on every other screen; each screen has its own code for them, and no other test looks at two screens at once.
it('the same words lead to the same place, on whatever screen they stand', () => {
  const wrong: string[] = [];
  let many = 0;
  for (const [words, on] of LEDS) {
    if (TWO.test(words) || on.size < 2) continue;
    many++;
    if (new Set(on.values()).size > 1) wrong.push(`“${words}”: ${[...on].map(([screen, to]) => `${to} on ${screen}`).join(', ')}`);
  }
  expect(wrong).toEqual([]);
  if (met.screens === SCREENS.length) expect(many).toBeGreaterThan(80);
});
// Catches: a button that waits for something and never wakes up in any state of any screen, and a field that takes no letter; each screen's own tests wake only the ones they are about.
it('no button waits for ever, and every field takes what is typed', () => {
  if (met.screens < SCREENS.length) return;
  expect([[...slept].filter((x) => !awake.has(x) && !NEVER.test(x)).sort(), [...deaf]]).toEqual([[], []]);
});
// Catches: a law that finds nothing to look at any more and so stays green for ever; no other check counts what a test touched.
it('the laws met what they are about', () => {
  expect([...LOOSE]).toEqual([]);
  if (met.screens < SCREENS.length) return;
  expect(met.keys).toBeGreaterThan(0);
  expect(met.fields).toBeGreaterThan(5);
  expect(met.pairs).toBeGreaterThan(0);
  expect(met.sliders).toBeGreaterThan(2);
  expect(met.again).toBeGreaterThan(3);
  expect(met.now).toBeGreaterThan(1);
  expect(met.clears).toBeGreaterThan(1);
  expect(met.sets).toBeGreaterThan(5);
  expect(met.ends).toBeGreaterThan(5);
  expect(met.answers).toBeGreaterThan(3);
  expect(met.rows).toBeGreaterThan(3);
  expect(met.points).toBeGreaterThan(3);
  expect(met.lines).toBeGreaterThan(30);
  expect(met.asked).toBeGreaterThan(3);
});
