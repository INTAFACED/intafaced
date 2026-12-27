// @vitest-environment happy-dom
import { act, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from './live/cell.ts';
import type { Known, Market, Order, Plug, Position, Quote, Trade, Holding, Dec } from './plug.ts';
import type { Asset, Figures } from './plug/markets.ts';
import type { Line, Money, Move, Place, Way } from './plug/money.ts';
import type { Page } from './ui/columns/trail.ts';
import { ColIs, HouseIs, type House } from './ui/columns/kit.tsx';
import { PageOf } from './ui/columns/pages.tsx';
import { Yours, Moves } from './ui/columns/coin.tsx';
import { Today } from './ui/columns/today.tsx';
import { Stage, CoinIs } from './ui/glass/stage.tsx';
import { GlassHome } from './ui/glass/home.tsx';
import { MarketsRoom } from './ui/glass/markets.tsx';
import { MoneyRoom } from './ui/glass/money.tsx';
import { ActivityRoom } from './ui/glass/activity.tsx';
import { PhoneCoin } from './ui/phone/coin.tsx';
import { PhoneHome } from './ui/phone/home.tsx';
import { MarketsRoom as PhoneMarkets } from './ui/phone/room-markets.tsx';
import { MoneyRoom as PhoneMoney } from './ui/phone/room-money.tsx';
import { ActivityRoom as PhoneActivity } from './ui/phone/room-activity.tsx';
import { PhoneDeal } from './ui/phone/deal.tsx';
import { Opens, type Any } from './ui/phone/opens.ts';
import { SheetIs } from './ui/phone/sheet.tsx';
import { Line as Through } from './ui/sheet/moment.ts';
import Glass from './ui/glass/index.tsx';
import Phone from './ui/phone/index.tsx';

import { Times } from './ui/columns/times.tsx';
import { Engine, Shell } from './ui/desk/core.tsx';
import { Strip, Wallet, Watch } from './ui/desk/parts/Markets.tsx';
import { Ledger } from './ui/desk/parts/Ledger.tsx';
import { LastOrders, LastPositions } from './ui/desk/parts/LastVisit.tsx';
import { Lists } from './ui/desk/parts/Lists.tsx';
import { AccountGlance } from './ui/desk/parts/Glance.tsx';
import Desktop from './ui/desk/index.tsx';
import { Head } from './ui/columns/kit.tsx';
import { parts } from './ui/desk/parts/index.ts';
import { Bench } from './ui/desk/boxes/Boxes.tsx';
import { TicketLink } from './ui/desk/Link.tsx';
import { MovingStop } from './ui/desk/parts/StopKeys.tsx';
import { HandsContext, type Hands } from './ui/desk/parts.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
const markets = COINS.flatMap(([base, name, at]) =>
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
  ),
);
const assets = COINS.map(([id, name]): Asset => ({
  id,
  symbol: id,
  name,
  group: 'crypto',
  main: id === 'SOL' ? 'SOL-USDC' : `${id}-PERP`,
  markets: [`${id}-PERP`, `${id}-USDC`],
  own: `${id}-USDC`,
  future: `${id}-PERP`,
  about: null,
}));
const priceOf = (m: string) => COINS.find(([c]) => m.startsWith(c))![2];
const quotes = Object.fromEntries(
  markets.map((m, i) => [
    m.id,
    partial<Quote>({
      mark: priceOf(m.id),
      last: priceOf(m.id),
      index: priceOf(m.id),
      bid: null,
      ask: null,
      change24h: ['0.01', '-0.02', '0.03', '-0.04'][i >> 1]!,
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
const orders = [order('o1', 'BTC', '51000'), order('o2', 'BTC', '52000'), order('o3', 'SOL', '111'), order('o4', 'BTC', '53000')];
const holding = (asset: string, where: Holding['where'], value: string): Holding => ({
  asset,
  name: COINS.find(([c]) => c === asset)?.[1] ?? 'US dollars',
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
  holding('ETH', 'trading', '3000'),
  holding('SOL', 'trading', '150'),
  holding('BTC', 'wallet', '60000'),
  holding('DOGE', 'wallet', '20'),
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
const trades = [trade('c1', 'SOL', 2, '21'), trade('c2', 'BTC', 30, '-22'), trade('c3', 'DOGE', 60, '23')];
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
const lines = [
  line('l1', 'SOL', 'SOL long closed', 2, { trade: 'c1' }),
  line('l2', 'BTC', 'BTC long closed', 30, { trade: 'c2' }),
  line('l3', null, 'Dollars came in', 40, { move: 'm1' }),
  line('l4', 'DOGE', 'DOGE long closed', 60, { trade: 'c3' }),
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
const moves = [move('m1', 'The first', '25', 'moving'), move('m2', 'The second', '35', 'moving')];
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
const calls: string[] = [];
function plugOf(): Plug {
  const parts = once((k) => {
    const [id = '', what = ''] = k.split('|');
    const some = lines.filter((l) => (!id || l.id === id) && (!what || l.what === what));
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
  const activityOf = (ask: { id?: string; what?: string } = {}) =>
    parts(`${ask.id ?? ''}|${ask.what && ask.what !== 'all' ? ask.what : ''}`) as never;
  const fields: Partial<Plug> = {
    mode: 'live',
    who: live({ as: 'person', name: 'Ada', blocked: null }),
    markets: live(markets),
    quotes: live(quotes),
    positions: live(positions),
    orders: live(orders),
    holds: live([]),
    told: live([]),
    holdings: live(holdings),
    dangers: live([]),
    fills: live([]),
    trades: live(trades),
    owned: live([]),
    history: live([]) as never,
    account: live(
      partial({
        equity: '1000',
        free: '500',
        withdrawable: '400',
        marginUsed: '100',
        openProfit: '10',
        everything: '64170',
        hasPlacedOrder: true,
      }),
    ),
    watchlist: { ...live(['BTC-PERP', 'SOL-PERP']), set: () => undefined },
    quote: once((m) => live(quotes[m]!)),
    book: once(() => live({ bids: [], asks: [] })),
    prints: once(() => live([])),
    candles: once(() => live([])),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    review: async () => new Promise(() => undefined),
    send: async () => new Promise(() => undefined),
    worth: once(() => live([])),
    change: once(() => live({ from: '1', to: '2', deposits: '0', withdrawals: '0', trading: '1', coins: '0', funding: '0', fees: '0' })),
    insights: live([]) as never,
    glance: live([]) as never,
    events: live([]),
    statements: live([]) as never,
    whatIf: () => ({ positions: [] }) as never,
    leaving: live({ words: 'ETH has no auto-close.', stays: { stops: 1, targets: 1, orders: 4 }, ends: 0, bare: ['ETH-PERP'], fix: null }),
    preview: (d: { size?: { amount: Dec } }) =>
      ({
        problems: [],
        before: short,
        after: short,
        size: d.size?.amount ?? '1',
        value: d.size?.amount ?? '100',
        margin: '10',
        price: '100',
        worst: '100',
        fee: '0',
        liquidation: { before: null, after: null },
      }) as never,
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
        ...live({ list: [], watched: 'always', room: null }),
        make: async (a: object) => (
          calls.push(`alert ${JSON.stringify(a)}`),
          { id: 'a1', market: 'BTC-PERP', price: '61000', way: 'up', madeAt: NOW, rang: null }
        ),
        remove: async (id: string) => void calls.push(`remove ${id}`),
        look: () => ({ way: 'up', away: '0.1', problem: null }),
        ways: live([]),
      } as never,
      inbox: { ...live({ list: [], unread: 0 }), arrives: () => () => undefined } as never,
      todo: live([]),
      swap: (ask: { from: string; to: string; amount: Dec }) =>
        ({
          problems: [],
          gives: { asset: ask.from, amount: ask.amount },
          gets: { asset: ask.to, amount: '1' },
          worst: '1',
          price: '150',
          cost: '1',
          fee: '1',
          smallest: '1',
          draft: { do: 'swap', from: ask.from, to: ask.to, amount: ask.amount },
        }) as never,
    }),
    money: partial<Money>({
      places: live([place('trading', 'Trading', '4150'), place('wallet', 'Your wallet', '60020')]),
      mayLeave: live('400'),
      gaps: live([]),
      ways: live([way('outside', 'wallet'), way('wallet', 'trading'), way('trading', 'wallet'), way('wallet', 'somebody')]),
      moves: live(moves),
      move: once((id) => live(moves.find((m) => m.id === id) ?? null)),
      people: live([
        { id: 'p1', name: 'Grace', address: '0x' + '1'.repeat(40), lastSent: NOW, times: 1, opens: null },
        { id: 'p2', name: 'Alan', address: '0x' + '2'.repeat(40), lastSent: NOW, times: 1, opens: null },
      ]),
      trades: live(trades),
      hasTraded: live(true),
      untold: live([]),
      statements: live([]),
      years: live([]),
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
      preview: () => ({ problems: [], way: null, amount: '1', fee: '0', arrives: '1', takes: 1, from: null, to: null, risk: null }),
    }),
  };
  return partial<Plug>(fields);
}

let box: HTMLElement, root: Root;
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
  for (const k of ['clientWidth', 'offsetWidth'] as const) vi.spyOn(HTMLElement.prototype, k, 'get').mockReturnValue(1600);
  for (const k of ['clientHeight', 'offsetHeight'] as const) vi.spyOn(HTMLElement.prototype, k, 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ ...size, toJSON: () => size });
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([size] as never);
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
  const pen: unknown = new Proxy(() => undefined, { get: (_, k) => (k === 'width' ? 1 : pen), apply: () => pen, set: () => true });
  HTMLCanvasElement.prototype.getContext = ((kind: string) => (kind === '2d' ? pen : null)) as never;
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: async () => [], ready: Promise.resolve(), check: () => true, addEventListener() {}, removeEventListener() {} },
  });
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => setTimeout(() => draw(performance.now()), 100));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  clock += 1_000_000;
  const from0 = clock - NOW;
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + from0);
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  for (const t of timesOf.values()) t.close();
  timesOf.clear();
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  first = null;
  late = [];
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
  tell: () => undefined,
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
    <Shell.Provider value={shell as never}>{page}</Shell.Provider>
  </Engine.Provider>
);
const way0 = { back: () => void opened.push('back'), shut: () => void opened.push('shut') };
const G = '0x' + '1'.repeat(40);
const LISTS: Page[] = [
  { k: 'worth' },
  { k: 'trades' },
  { k: 'place', where: 'trading' },
  { k: 'place', where: 'wallet' },
  { k: 'next' },
  { k: 'away' },
  { k: 'activity' },
  { k: 'people' },
  { k: 'order', id: 'o2' },
  { k: 'move', id: 'm2' },
  { k: 'line', id: 'l2' },
];
const FORMS: Page[] = [
  { k: 'markets', buy: true },
  { k: 'coin', id: 'BTC' },
  { k: 'coin', id: 'ETH' },
  { k: 'coin', id: 'SOL' },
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
type Draw = (p: Plug) => JSX.Element;
/** `before`: the same screen about something else. Whoever goes from one to the other sees nothing of the first. */
type Screen = [name: string, about: string | null, draw: Draw, before?: Draw];
const ELSE: Record<string, string> = {
  BTC: 'ETH',
  ETH: 'BTC',
  SOL: 'BTC',
  'BTC-PERP': 'ETH-PERP',
  'ETH-PERP': 'BTC-PERP',
  o2: 'o3',
  m2: 'm1',
  l2: 'l1',
  c2: 'c1',
  trading: 'wallet',
  wallet: 'trading',
};
const other = <P extends Any>(p: P): P => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, ELSE[v as string] ?? v])) as P;
const coinOf = (p: object): string | null => {
  const v = p as { id?: string; market?: string; k?: string };
  return v.market?.split('-')[0] ?? (COINS.some(([c]) => c === v.id) ? v.id! : v.k === 'order' ? 'BTC' : null);
};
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
const hands = partial<Hands>({
  press: (market, price, side) => void opened.push({ market, price, side }),
  review: (draft) => void opened.push({ k: 'sure', draft }),
  open: (what) => void opened.push({ edit: what }),
  find: (words) => void opened.push({ find: words }),
  held: live(null),
});
const Box = ({ of }: { of: () => ReactNode }): JSX.Element => <>{of()}</>;
const SCREENS: Screen[] = [
  ['mac home', null, (p) => mac(<GlassHome dock={null} />, p)],
  ['mac markets', 'BTC', (p) => mac(<MarketsRoom trail={[]} {...way0} />, p)],
  ['mac money', null, (p) => mac(<MoneyRoom trail={[]} {...way0} />, p)],
  ['mac activity', null, (p) => mac(<ActivityRoom trail={[]} {...way0} />, p)],
  ...[...LISTS, ...FORMS].map((x): Screen => [
    `mac ${say(x)}`,
    coinOf(x),
    (p) => mac(<Stage trail={[x]} {...way0} />, p),
    (p) => mac(<Stage trail={[other(x)]} {...way0} />, p),
  ]),
  ...LISTS.map((x): Screen => [
    `columns ${say(x)}`,
    coinOf(x),
    (p) => mac(<PageOf page={x} />, p),
    (p) => mac(<PageOf page={other(x)} />, p),
  ]),
  ['columns yours', 'BTC', (p) => mac(<Yours a={assets[0]!} rows={40} />, p), (p) => mac(<Yours a={assets[1]!} rows={40} />, p)],
  ['columns moves', null, (p) => mac(<Moves a={assets[0]!} />, p), (p) => mac(<Moves a={assets[1]!} />, p)],
  ['columns head', null, (p) => mac(<Head name="Bitcoin" press={() => void opened.push({ k: 'coin', id: 'BTC' })} />, p)],
  ['phone home', null, (p) => mac(<PhoneHome />, p)],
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
  ['desk last positions', null, (p) => desk(<LastPositions rows={positions} />, p)],
  ['desk last orders', null, (p) => desk(<LastOrders rows={orders} />, p)],
  ['desk lists', null, (p) => desk(<Lists daily={p.daily!} />, p)],
  ...parts
    .filter((x) => x.kind !== 'chart')
    .map((x): Screen => [
      `desk ${x.kind}`,
      x.market ? 'ETH' : null,
      (p) =>
        desk(
          <Bench>
            <TicketLink>
              <HandsContext.Provider value={hands}>
                <MovingStop>
                  <Box
                    of={() =>
                      x.view({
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
                </MovingStop>
              </HandsContext.Provider>
            </TicketLink>
          </Bench>,
          p,
        ),
    ]),
];

// ---- what somebody reads on a button, and what that has to lead to
const wordsOf = (el: Element): string => {
  const out: string[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) out.push(walk.currentNode.textContent!.trim());
  return [...out, el.getAttribute('aria-label') ?? '', el.getAttribute('title') ?? ''].filter(Boolean).join(' ').replace(/\s+/g, ' ');
};
type Thing = [kind: string, id: string, says: RegExp];
const THINGS: Thing[] = [
  ...COINS.map(([id, name]): Thing => ['coin', id, new RegExp(`\\b(${id}|${name})\\b`)]),
  ['order', 'o1', /\b51,?000/],
  ['order', 'o2', /\b52,?000/],
  ['order', 'o4', /\b53,?000/],
  ['order', 'o3', /\b111\b/],
  ['move', 'm1', /\$25\.00/],
  ['move', 'm2', /\$35\.00/],
  ...lines.map((l): Thing => ['line', l.id, new RegExp(l.words)]),
  ['somebody', '0x' + '1'.repeat(40), /\bGrace\b/],
  ['somebody', '0x' + '2'.repeat(40), /\bAlan\b/],
];
const COIN_OF: Record<string, string> = { ...Object.fromEntries(orders.map((o) => [o.id, o.market.split('-')[0]!])) };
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
    market = d.market ?? d.draft?.market;
  if (market) out.push(['coin', market.split('-')[0]!]);
  else if (d.id && COINS.some(([c]) => c === d.id)) out.push(['coin', d.id]);
  if (d.k === 'order' || d.k === 'move' || d.k === 'line') out.push([d.k, d.id!]);
  if (d.k === 'order') out.push(['coin', COIN_OF[d.id!]!]);
  if (d.k === 'send') out.push(['somebody', d.to!]);
  return out;
}
/** What the nearest words around the button name of this kind, and after all of them what the page is about. */
function named(b: Element, kind: string, page: string | null): string[] {
  for (let el: Element | null = b; el && el !== box.parentElement; el = el.parentElement) {
    const words = wordsOf(el),
      all = THINGS.filter(([k, , says]) => k === kind && says.test(words)).map(([, id]) => id);
    if (all.length) return all;
  }
  return kind === 'coin' && page ? [page] : [];
}
const is =
  (k: string, more: object = {}) =>
  (d: Dest): boolean =>
    d.k === k && Object.entries(more).every(([a, v]) => (d as Record<string, unknown>)[a] === v);
const any =
  (...of: ((d: Dest) => boolean)[]) =>
  (d: Dest): boolean =>
    of.some((f) => f(d));
/** Words that mean one thing everywhere. Only a press that opens something is held against them. */
const MEANS: [RegExp, (d: Dest) => boolean][] = [
  [/^(Add|Add money.*|Bringing money in.*)$/, is('add')],
  [/^(Send|Send to somebody.*|New|Somebody new.*)$/, any(is('people'), is('send'))],
  [/^(Withdraw|To your wallet|Move (it )?to your wallet)$/, is('shift', { to: 'wallet' })],
  [/^(To trading|Move to trading)$/, is('shift', { to: 'trading' })],
  [/^Your wallet to trading\b/, is('shift', { from: 'wallet', to: 'trading' })],
  [/^Trading to your wallet\b/, is('shift', { from: 'trading', to: 'wallet' })],
  [/^Buy$/, any(is('markets', { buy: true }), is('swap', { way: 'buy' }))],
  [/^Sell$/, any(is('swap', { way: 'sell' }), is('sell'))],
  [/^Long$/, is('trade', { side: 'long' })],
  [/^Short$/, is('trade', { side: 'short' })],
  [/^((Move|Set) )?auto-(sell|close|buy)\b/i, is('exit', { what: 'stop' })],
  [/^((Move|Set) )?(a )?target\b/i, is('exit', { what: 'target' })],
  [/^Tell me at a price\b/, is('alert')],
  [/^(Half|Close half.*)$/, (d) => d.draft?.do === 'close' && d.draft.share === '0.5'],
  [/^(Close|Close Close)$/, (d) => d === ('shut' as never) || (d.draft?.do === 'close' && d.draft.share === '1')],
  [/^Close all$/, (d) => d.draft?.do === 'close all'],
  [/^Cancel it$/, (d) => d.draft?.do === 'cancel'],
  [/^Open on the desk\b/, (d) => d['room'] === 'desk'],
  [/^Home\b/, (d) => d['room'] === 'home'],
  [/^Markets$/, any(is('markets'), (d) => d['room'] === 'markets')],
  [/^(What you own|Where it lies|What it is made of)\b/, is('worth')],
  [/^(In the last 24 hours|What moved lately|Your trades and other fees|\d+ earlier)\b/, is('activity')],
  [/^Comes next\b/, is('next')],
  [/^Look at\b/, is('coin')],
];
/** A held button says so itself, and a button that tells what was done has done it. */
const QUIET = /^(Hold |It is set|Press a key)/;
const chosenOf = (b: Element): string | null =>
  b.getAttribute('aria-selected') ?? b.getAttribute('aria-checked') ?? b.getAttribute('aria-pressed');
const typed = (): string => [...box.querySelectorAll<HTMLInputElement>('input,textarea,select')].map((i) => i.value).join('|');
/** Whether anything on the screen became something else through it: what is drawn, or what stands in a field. */
async function changes(act: () => Promise<unknown>): Promise<boolean> {
  let some = false;
  const seen = new MutationObserver(() => {
      some = true;
    }),
    was = typed();
  seen.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  await act();
  some ||= seen.takeRecords().length > 0;
  seen.disconnect();
  return some || typed() !== was;
}
const settle = async (): Promise<void> => {
  await act(async () => void vi.advanceTimersByTime(600));
  // Its files come a moment later: they are here already, and only take their turn.
  for (let i = 0; i < 5000 && /Opening…/.test(box.textContent!); i++) await act(() => new Promise((then) => setImmediate(then)));
};
const show = async (el: JSX.Element): Promise<void> => {
  await act(async () => root.render(el));
  await settle();
};
async function press(b: HTMLElement): Promise<boolean> {
  await act(async () => b.focus());
  if (!b.isConnected) return true;
  return changes(() =>
    act(async () => {
      b.click();
      const id = b.getAttribute('popovertarget');
      if (id) (document.getElementById(id) as HTMLElement & { togglePopover(): void }).togglePopover();
    }),
  );
}
const key = (el: Element | Window, k: string, more: KeyboardEventInit = {}): Promise<boolean> =>
  act(async () => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more })));

/** The next button that wasn't pressed yet: the same words twice are two buttons. */
function unpressed(done: Set<string>): HTMLButtonElement | undefined {
  const met = new Map<string, number>();
  return [...box.querySelectorAll<HTMLButtonElement>(LIVE)].find((b) => {
    if (b.closest(AWAY)) return false;
    const words = `${b.className}|${b.textContent}|${b.getAttribute('aria-label') ?? ''}`,
      n = met.get(words) ?? 0;
    met.set(words, n + 1);
    const fresh = !done.has(`${words}|${n}`);
    if (fresh) done.add(`${words}|${n}`);
    return fresh;
  });
}
const LIVE = 'button:not([disabled],[aria-disabled=true]),[role=button]';
/** Kept but not shown, or under something that lies over it: nobody can press there. */
const AWAY = '[style*="display: none"],[hidden],[inert]';
/** The words somebody sees: what is kept behind them isn't there. */
function inSight(): string {
  const out: string[] = [],
    walk = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) =>
      n.nodeType === 1 && (n as Element).matches('[style*="display: none"],[hidden]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    );
  while (walk.nextNode()) if (walk.currentNode.nodeType === 3) out.push(walk.currentNode.textContent!);
  return out.join('');
}
/** Presses everything on the screen, also what comes only through a press, and holds each button to its words. */
async function pressAll(page: string | null): Promise<string[]> {
  const wrong: string[] = [],
    done = new Set<string>();
  const next = async (): Promise<HTMLButtonElement | undefined> => {
    for (let i = 0; i < 4; i++) {
      const b = unpressed(done);
      if (b || !box.querySelector('[inert]')) return b;
      await escape();
    }
    return undefined;
  };
  for (let b = await next(); b && done.size < 300; b = await next()) {
    const says = wordsOf(b),
      chosen = chosenOf(b),
      want = Object.fromEntries(['coin', 'order', 'move', 'line', 'somebody'].map((k) => [k, named(b!, k, page)]));
    opened.length = calls.length = 0;
    const changed = await press(b);
    for (const d of opened as Dest[]) {
      if (!d) continue;
      for (const [kind, id] of about(d))
        if (want[kind]!.length && !want[kind]!.includes(id))
          wrong.push(`“${says}” names ${want[kind]!.join(', ')} and opens ${JSON.stringify(d)}`);
      const mean = MEANS.find(([w]) => w.test(says));
      if (mean && !mean[1](d)) wrong.push(`“${says}” opens ${JSON.stringify(d)}`);
    }
    if (!opened.length && !calls.length && !changed && chosen !== 'true' && !QUIET.test(says)) wrong.push(`“${says}” does nothing`);
  }
  return wrong;
}
/** What the screen shows: its words, and which buttons take a press. */
const shown = (): string[] => [
  box.textContent!,
  ...[...box.querySelectorAll<HTMLElement>('button,[role=button]')].map(
    (b) => `${wordsOf(b)}${b.matches(LIVE) ? '' : ' (waits)'} ${chosenOf(b) ?? ''}`,
  ),
];

const here = (what: string): HTMLElement[] =>
  [...box.querySelectorAll<HTMLElement>(what)].filter((b) => !b.closest(AWAY) && !b.matches(':disabled,[aria-disabled=true]'));

/** Escape, and what a browser does with it by itself when nobody takes it: it closes its small window or its dialog. */
async function escape(small?: HTMLElement | null): Promise<void> {
  if (!(await key(document.activeElement ?? document.body, 'Escape'))) return;
  await act(async () => {
    if (small) return popover(small, false);
    const d = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    if (d?.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
  });
}
/** They unfold a part of the page itself, over nothing: there Escape belongs to the page. */
const FOLDS = /^(More|At each level)\b/;
/** What a press opens says so, and the same press or Escape closes it, with the focus where it was. */
async function folds(): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < here('button[aria-expanded]').length; i++) {
    const one = (): HTMLElement => here('button[aria-expanded]')[i] ?? document.createElement('b');
    const says = wordsOf(one()),
      open = (): boolean => one().getAttribute('aria-expanded') === 'true';
    if (open()) continue;
    await press(one());
    if (!open()) {
      if (!opened.length && !box.querySelector('[inert]')) out.push(`“${says}” doesn’t open`);
      continue;
    }
    await press(one());
    if (open()) out.push(`a second press on “${says}” keeps it open`);
    else await press(one());
    const small = document.getElementById(one().getAttribute('popovertarget') ?? '');
    await escape(small);
    if (open() && FOLDS.test(says)) await press(one());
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
    const words = row.map(wordsOf),
      // Several at once, as the columns of a table, are no choice of one.
      one = row.filter((b) => chosenOf(b) === 'true').length === 1 && row.length > 2,
      saw = new Map<number, string>(),
      order = [...words.keys(), ...[...words.keys()].reverse()];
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

/** Enter in a field does what the button beside it says it does. */
async function fields(): Promise<string[]> {
  const main = (): HTMLElement | undefined => here('button').find((b) => /\bEnter$/.test(wordsOf(b)));
  const out: string[] = [];
  for (let i = 0; i < here('input:not([type=checkbox],[type=radio],[type=range],[type=file])').length; i++) {
    const field = here('input:not([type=checkbox],[type=radio],[type=range],[type=file])')[i] as HTMLInputElement;
    await act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '50');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
    const b = main();
    if (!b || !field.isConnected) continue;
    opened.length = calls.length = 0;
    await press(b);
    const by = JSON.stringify([...opened, ...calls]);
    if (by === '[]' || !field.isConnected || QUIET.test(wordsOf(b))) continue;
    met.fields++;
    opened.length = calls.length = 0;
    if (await key(field, 'Enter')) await act(async () => field.form?.requestSubmit());
    const with_ = JSON.stringify([...opened, ...calls]);
    if (with_ !== by) out.push(`Enter in “${field.getAttribute('aria-label') ?? field.name}” opens ${with_} and “${wordsOf(b)}” ${by}`);
  }
  return out;
}

/** How often each law had something to look at: one that never has holds nothing. */
const met = { screens: 0, keys: 0, fields: 0 };
it.each(SCREENS)(
  '%s: what came late or was another before leads where it says, and no button is dead',
  async (_name, page, draw, before) => {
    await show(draw(plugOf()));
    const fresh = shown();
    const wrong = [...(await folds()), ...(await choices()), ...(await keys()), ...(await fields())];
    await act(async () => root.render(null));
    localStorage.clear();
    first = 'loading';
    await show(draw(plugOf()));
    await act(async () => answer());
    await settle();
    expect(shown()).toEqual(fresh);
    await act(async () => root.render(null));
    localStorage.clear();
    first = 'another';
    const plug = plugOf();
    await show((before ?? draw)(plug));
    await act(async () => answer());
    await show(draw(plug));
    expect(shown()).toEqual(fresh);
    expect([...wrong, ...(await pressAll(page))]).toEqual([]);
    met.screens++;
  },
);
it('the laws met what they are about', () => {
  if (met.screens < SCREENS.length) return;
  expect(met.keys).toBeGreaterThan(0);
  expect(met.fields).toBeGreaterThan(5);
});

// ---- the three products whole, with the browser's own way back
const address = (v: object): string => '/' + Object.values(v).filter(Boolean).join('/');
const word = (el: Element): string => wordsOf(el).split(' ')[0]!;
const button = (words: string | RegExp, where: ParentNode = document): HTMLElement => {
  const b = [...where.querySelectorAll<HTMLElement>('button')].find(
    (x) =>
      !x.closest(AWAY) &&
      !x.closest('.sh-head:not([data-any])') &&
      (typeof words === 'string' ? wordsOf(x).startsWith(words) : words.test(wordsOf(x))),
  );
  if (!b) throw new Error(`no button “${words}”`);
  return b;
};
const lies = (): Element | undefined =>
  [...document.querySelectorAll('[role=dialog],dialog,.stage')]
    .filter((x) => !x.closest('[style*="display: none"],[popover]') && !(x.classList.contains('sh') && !x.classList.contains('on')))
    .at(-1);
const back = async (): Promise<void> => {
  history.back();
  await settle();
};
const PRODUCTS: [string, (p: Plug) => JSX.Element][] = [
  ['Mac', (p) => <Glass plug={p} at={{ room: 'home' }} leave={(v) => void opened.push(v)} href={address} />],
  ['phone', (p) => <Phone plug={p} at={{ room: 'home' }} leave={(v) => void opened.push(v)} href={address} />],
];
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
it.each(PRODUCTS)('%s: what opens over a page goes with its cross, Escape and Back, and leaves no step behind', async (_name, draw) => {
  const way = wayBack();
  await show(draw(plugOf()));
  const wrong: string[] = [];
  for (const words of ['What you own', 'Comes next', 'Bitcoin', 'BBitcoin', 'Add', 'Buy', 'Send'])
    for (const how of ['cross', 'Escape', 'Back', 'veil']) {
      const b = [...box.querySelectorAll<HTMLElement>('button')].find(
        (x) => !x.closest(AWAY) && wordsOf(x).replace(/ /g, '').startsWith(words.replace(/ /g, '')),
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
      if (how === 'cross') await press([...over.querySelectorAll<HTMLElement>('button')].find((x) => /^Close/.test(wordsOf(x)))!);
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
it('the desk: every window goes with its cross, Escape and the key that opened it, and what is under it can be used again', async () => {
  const wrong: string[] = [];
  await show(desktop(plugOf()));
  const dialog = (): Element | undefined => [...document.querySelectorAll('[role=dialog]:not([popover]),dialog')].at(-1),
    open: [string, () => Promise<unknown>, RegExp][] = [
      ['the key guide by “?”', () => key(document.body, '?'), /keys/i],
      ['the search by “/”', () => key(document.body, '/'), /search|command/i],
      ['the search by its button', () => press(button('Search')), /search|command/i],
      ['the search by its keys', () => key(document.body, 'k', { ctrlKey: true }), /search|command/i],
      ['the settings', () => press(button('Desk settings')), /settings/i],
      ['the key guide by its button', () => press(button('? Desk keys')), /keys/i],
      ['the account', () => press(button('Trading account')), /account/i],
      ['what can hurt', () => press(button('What can hurt me?')), /hurt/i],
    ];
  for (const [name, does, says] of open)
    for (const how of ['Escape', 'cross', 'again']) {
      if (how === 'again' && !name.includes('“?”')) continue;
      await does();
      await settle();
      const over = dialog();
      if (!over || !says.test(over.outerHTML)) {
        wrong.push(`${name}: ${over ? 'another window' : 'nothing'} opens`);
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
      if (dialog() || box.querySelector('.workArea[inert]')) {
        wrong.push(`${how} keeps ${name}`);
        await show(<b />);
        await show(desktop(plugOf()));
      }
    }
  expect(wrong).toEqual([]);
});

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
