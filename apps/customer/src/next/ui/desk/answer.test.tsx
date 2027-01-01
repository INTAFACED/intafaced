// @vitest-environment happy-dom
/** The desk's search, asked what was paid. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Change, Danger, Event, Known, Live, Market, Order, Plug, Position, Quote, Trade, Who } from '../../plug';
import type { Asset, MarketsPart } from '../../plug/markets';
import type { Activity, Day, Line, Sums } from '../../plug/money';
import type { Paid, Rest, Told } from '../../plug/rest';
import { told as answered } from '../../live/rest/told';
import { bringManual } from '../../base/manual.ts';
import { asked } from '../glass/asked';
import { pageAt } from '../columns/trail';
import { Commands, useDeskReader } from './Commands';
import { Engine, Shell } from './core';

vi.mock('./ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
vi.mock('./boxes/Boxes', () => ({
  parts: [],
  useBench: () => ({ store: {}, hand: {} }),
  useDesk: () => DESK,
}));
const DESK = vi.hoisted(() => ({ desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null }));
vi.mock('./boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const eth = partial<Market>({
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  name: 'Ethereum',
  kind: 'perp',
  group: 'crypto',
  open: true,
  priceStep: () => '0.1',
});
const asset = partial<Asset>({
  id: 'ETH',
  symbol: 'ETH',
  name: 'Ethereum',
  group: 'crypto',
  main: 'ETH-PERP',
  markets: ['ETH-PERP'],
  own: null,
});
let paid: Known<readonly Paid[]>;
let dangers: Known<readonly Danger[]>;
let orders: Known<readonly Order[]>;
/** Whether the empty line offers a question. */
let asksItself = false;
const watching = new Set<() => void>();
const told = vi.fn((words: string): Told | null =>
  paid.is === 'known' && /pay in (fees|funding)/.test(words)
    ? {
        title: '−$7.25 in fees this week',
        lines: [
          { words: 'Fees', amount: '-7.25' },
          { words: 'Funding', amount: '1.5' },
        ],
        go: null,
        topic: null,
        about: { kind: 'something else', id: null },
      }
    : null,
);
const plug = partial<Plug>({
  mode: 'test',
  lines: {
    get on() {
      return asksItself;
    },
    now: live(null),
  } as never,
  who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
  rest: partial<Rest>({
    told,
    paid: { read: () => paid, watch: (tell) => (watching.add(tell), () => watching.delete(tell)) },
    uncounted: () => null,
    find: () => [],
    asks: live([]),
  }),
  events: live<readonly Event[]>([]),
  markets: live([eth]),
  positions: live([]),
  holds: live([]),
  orders: { read: () => orders, watch: () => () => {} },
  dangers: { read: () => dangers, watch: () => () => {} },
  holdings: live([]),
  money: partial<import('../../plug/money').Money>({
    gaps: live([]),
    moves: live([]),
    places: live([]),
    ways: live([]),
    people: live([]),
    statements: live([]),
    mayLeave: live('0'),
  }),
  watchlist: { ...live([]), set: () => undefined },
  quotes: live({}),
  account: live(partial<Account>({})),
  quote: () => live(partial<Quote>({ mark: '1570.9', change24h: '0.63' })),
  book: () => live({ bids: [], asks: [] }),
  daily: partial<MarketsPart>({
    assets: live([asset]),
    asset: () => live(asset),
    find: () => [],
    alerts: { ...live({ list: [] }), ways: live([]) } as never,
    lists: live([]) as never,
    inbox: live([]) as never,
  }),
  say: () => ({ draft: null, parts: [], problems: [], next: [] }),
});
const go = vi.fn();
const shell = { market: 'ETH-PERP', connected: true, popup: () => {}, go, review: () => {}, tell: () => {} } as never;
function Desk({ text }: { text: string }) {
  return <Commands initial={text} {...useDeskReader()} />;
}

let root: Root;
const type = (text: string) =>
  act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Desk key={text} text={text} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
const says = () => document.querySelector('.inkbody')?.textContent ?? '';
beforeEach(() => {
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  paid = { is: 'known', value: [], at: 0 };
  dangers = { is: 'known', value: [], at: 0 };
  orders = { is: 'known', value: [], at: 0 };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => {
  asksItself = false;
  return act(async () => root.unmount());
});

/** No answer of ours, and it says so: what stands nearest to the words follows, and none of it is a figure. */
const NOTHING = /^(?:Closest to that|I can’t answer that yet)/;
// Catches: "No matches" on the desk for what every other room answers, or the sum of all fees told to somebody who asked about one coin (#18697).
test('a question about the own account is answered where no row fits it', async () => {
  for (const text of ['what did I pay in fees this week?', 'fees this week', 'funding this week']) {
    await type(text);
    expect(says(), text).toContain('−$7.25 in fees this week');
    expect(says(), text).toContain('Fees−$7.25Funding+$1.50');
    expect(says(), text).not.toContain('No matches');
  }
  for (const text of ['what did I pay in fees on eth this week?', 'what does everybody pay in fees']) {
    await type(text);
    expect(says(), text).toMatch(NOTHING);
    expect(says(), text).not.toMatch(/\$|7\.25/);
  }
});

// Catches: "No matches" for as long as the search stands open, because what was paid is only read while somebody watches it.
test('the answer comes by itself when the account has been read', async () => {
  paid = { is: 'loading' };
  await type('what did I pay in fees this week?');
  expect(says()).toBe('Reading your account…');
  await act(async () => {
    paid = { is: 'known', value: [], at: 0 };
    for (const tell of watching) tell();
  });
  expect(says()).toContain('−$7.25 in fees this week');
});

// Catches: "No matches" for "Am I safe?" on the desk while Home answers it, with the switch for the one line off.
test('"Am I safe?" gets the same answer as on Home', async () => {
  await import('../glass/stage-told');
  await type('Am I safe?');
  await vi.waitFor(() => expect(says()).toContain('Nothing of yours needs you now'), { interval: 1 });
  dangers = {
    is: 'known',
    value: [{ kind: 'closed market', words: 'Apple is closed until Monday', cost: null, fix: null, market: 'AAPL-PERP' }],
    at: 0,
  };
  await type('am I in danger?');
  await vi.waitFor(() => expect(says()).toContain('One thing to know'), { interval: 1 });
  expect(says()).toContain('Apple is closed until Monday');
  expect(says()).not.toContain('No matches');
});

// Catches: the empty line showing a question that no key and no press asks, so that Enter opens a chart instead (seen on the beta on 26 Dec 2026).
test('the question in the empty line is asked with Tab, and with a press', async () => {
  asksItself = true;
  const field = () => document.querySelector<HTMLInputElement>('input[role=combobox]')!;
  await type('');
  expect(field().placeholder).toBe('Am I safe?');
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
  expect(field().value).toBe('Am I safe?');
  await vi.waitFor(() => expect(says()).toContain('Yes. Nothing is invested now, so price drops can’t lower your dollars'), {
    interval: 1,
  });
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await type('');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Ask: Am I safe?"]')!.click());
  expect(field().value).toBe('Am I safe?');
});

// Catches: "I don’t understand that question" on the desk for what Home answers, and the time away told of an account somebody only looks at.
test('"What happened while I was away?" tells what became of it, and what closed', async () => {
  await import('../glass/stage-told');
  const since = Date.now() - 3 * 3_600_000;
  const sum: { now: Known<Change> } = { now: { is: 'loading' } };
  const tell = new Set<() => void>();
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { daily, money } = plug;
  Object.assign(own, {
    daily: { ...daily, away: live({ since, moved: [], told: [] }) },
    money: { ...money, activity: () => live(null) },
    fills: live([]),
    changeSince: () => ({ read: () => sum.now, watch: (run: () => void) => (tell.add(run), () => tell.delete(run)) }),
    trades: live([
      { id: 't1', market: 'ETH-PERP', side: 'long', result: '-12.4', ended: 'stop', closedAt: since + 60_000 },
      { id: 't0', market: 'ETH-PERP', side: 'long', result: '99', ended: 'by hand', closedAt: since - 60_000 },
    ]),
  });
  try {
    await type('What happened while I was away?');
    await vi.waitFor(() => expect(says()).toBe('Reading your account…'), { interval: 1 });
    await act(async () => {
      sum.now = {
        is: 'known',
        value: {
          from: '100',
          to: '85.1',
          deposits: '0',
          withdrawals: '0',
          trading: '-12.4',
          coins: '0',
          funding: '-0.5',
          fees: '-2',
          by: [],
        },
        at: 0,
      };
      for (const run of tell) run();
    });
    await vi.waitFor(() => expect(says()).toContain('since you left, 3 h ago'), { interval: 1 });
    expect(says()).toContain('In the meantime, each trade since it openedETH long stopped−$12.40');
    expect(says()).not.toContain('99');
    own.mode = 'watching';
    await type('what did I miss?');
    expect(says()).toMatch(NOTHING);
    expect(says()).not.toMatch(/since you left|12\.40/);
  } finally {
    Object.assign(own, { mode: 'test', daily, money, fills: undefined, changeSince: undefined, trades: undefined });
  }
});

// Catches: "No matches" on the desk for what Home's card says, an answer without a way to its page (#19821), or "New trade" in its place once the apostrophe is a keyboard's (#19919).
test('"what comes next" is answered on the desk with Home’s own list, and leads to its page', async () => {
  await import('../glass/stage-told');
  orders = {
    is: 'known',
    value: [
      partial<Order>({ id: 'a', market: 'ETH-PERP', side: 'buy', role: 'entry', size: '2', filled: '0', price: '1500', trigger: null }),
    ],
    at: 0,
  };
  for (const words of [
    'upcoming',
    'comes next',
    'what comes next',
    'what’s next?',
    "what's next",
    'whats next',
    'what happens next',
    'was kommt als Nächstes',
  ]) {
    await type(words);
    await vi.waitFor(() => expect(says(), words).toContain('One thing comes by itself'), { interval: 1 });
    expect(says(), words).toContain('Buy 2 ETHat 1,500.0');
  }
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Upcoming')!.click());
  expect(go.mock.calls).toEqual([['activity', undefined, 'next']]);
  expect(pageAt({ room: 'activity', part: 'next' })).toEqual({ k: 'next' });
  orders = { is: 'loading' };
  await type('what comes next');
  await vi.waitFor(() => expect(says()).toContain('Reading upcoming activity…'), { interval: 1 });
  expect(says()).not.toContain('Nothing');
  orders = { is: 'known', value: [], at: 0 };
  await type('what’s next');
  await vi.waitFor(() => expect(says()).toContain('No scheduled activity or pending price triggers.'), { interval: 1 });
});

// Catches: "No matches" on the desk for the last trade in one coin, or an answer that stays as it was when that trade has been read (#19840).
test('"my last ETH trade" is answered on the desk with Home’s own answer, and leads to Activity', async () => {
  await import('../glass/stage-told');
  go.mockClear();
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { money, trades } = plug,
    heard = new Set<() => void>(),
    closedAt = Date.now() - 3_600_000;
  let list: Known<readonly Trade[]> = { is: 'loading' };
  const feed: Live<readonly Trade[]> = { read: () => list, watch: (tell) => (heard.add(tell), () => heard.delete(tell)) };
  const tell = (value: readonly Trade[]) =>
    act(async () => {
      list = { is: 'known', value, at: 0 };
      for (const run of heard) run();
    });
  Object.assign(own, { trades: live([]), money: { ...money, trades: feed, untold: live([]), cut: live(false) } });
  try {
    await type('my last ETH trade');
    await vi.waitFor(() => expect(says()).toContain('Your ended trades are still being read'), { interval: 1 });
    await tell([]);
    expect(says()).toContain('You have no closed ETH trade');
    await tell([partial<Trade>({ id: 't', market: 'ETH-PERP', side: 'long', result: '-12.4', openedAt: closedAt - 3_600_000, closedAt })]);
    for (const words of ['my last ETH trade', 'how did my ETH trade go', 'mein letzter ETH-Trade', 'how did my last trade go']) {
      await type(words);
      await vi.waitFor(() => expect(says(), words).toContain('Your last trade: ETH long, −$12.40'), { interval: 1 });
    }
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open Activity')!.click());
    expect(go.mock.calls).toEqual([['activity', undefined, undefined]]);
  } finally {
    Object.assign(own, { money, trades });
  }
});

// Catches: "I don’t understand that question" on the desk for a purchase that Activity lists, or an answer that stays as it was when it has been read (#19850).
test('"when did I buy ETH" is answered on the desk with Activity’s own line, and leads there', async () => {
  await import('../glass/stage-told');
  go.mockClear();
  asksItself = true;
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { money } = plug,
    heard = new Set<() => void>(),
    at = new Date().setHours(5, 32, 0, 0);
  let list: Known<Activity> = { is: 'loading' };
  const feed = {
    read: () => list,
    watch: (tell: () => void) => (heard.add(tell), () => void heard.delete(tell)),
    older: () => Promise.resolve(false),
  };
  const tell = (lines: readonly Line[]) =>
    act(async () => {
      list = { is: 'known', value: partial<Activity>({ lines, sums: partial<Sums>({}), gaps: [], more: false }), at: 0 };
      for (const run of heard) run();
    });
  Object.assign(own, { money: { ...money, cut: live(false), activity: () => feed } });
  try {
    await type('when did I buy ETH');
    await vi.waitFor(() => expect(says()).toContain('Your trades are still being read'), { interval: 1 });
    await tell([]);
    expect(says()).toContain('You haven’t bought ETH here');
    await tell([partial<Line>({ id: 'l', at, what: 'trade', words: 'ETH-PERP bought', more: '5.96 at 1500.1', market: 'ETH-PERP' })]);
    expect(says()).toContain('ETH bought 5.96 at 1,500.1, 05:32');
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open Activity')!.click());
    expect(go.mock.calls).toEqual([['activity', undefined, undefined]]);
  } finally {
    Object.assign(own, { money });
  }
});

// Catches: "I don’t understand that question" on the desk for how all trades in one coin went, or an answer that waits for good for what was booked (#19927).
test('"how did my ETH trades go" is answered on the desk with Home’s own sum, and leads to the coin', async () => {
  await import('../glass/stage-told');
  go.mockClear();
  asksItself = true;
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { money } = plug,
    heard = new Set<() => void>();
  let list: Known<readonly Day[]> = { is: 'loading' };
  const feed: Live<readonly Day[]> = { read: () => list, watch: (tell) => (heard.add(tell), () => heard.delete(tell)) };
  Object.assign(own, { money: { ...money, days: () => feed } });
  try {
    await type('how did my ETH trades go');
    await vi.waitFor(() => expect(says()).toContain('Your past trades are still being read'), { interval: 1 });
    await act(async () => {
      list = {
        is: 'known',
        value: [partial<Day>({ at: 0, booked: '-1.01', markets: [{ market: 'ETH-PERP', booked: '-1.01', made: '-1.01' }] })],
        at: 0,
      };
      for (const run of heard) run();
    });
    for (const words of ['how did my ETH trades go', 'How did my Ethereum trades go?', 'how much did I lose on ETH']) {
      await type(words);
      await vi.waitFor(() => expect(says(), words).toContain('Your ETH trades lost $1.01 in all'), { interval: 1 });
    }
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open Ethereum')!.click());
    expect(go.mock.calls).toEqual([['coin', undefined, 'ETH']]);
    expect(pageAt({ room: 'coin', part: 'ETH' })).toEqual({ k: 'coin', id: 'ETH' });
  } finally {
    Object.assign(own, { money });
  }
});

// Catches: "Your 72 trades lost $569.97 in the last 7 days" for "what did I lose on SOL", because one line below that sum names SOL (#20069).
test('what one coin lost is never answered with the sum of all of them, also where a line of it names that coin', async () => {
  await import('../glass/stage-told');
  const now = Date.now(),
    day = new Date(now).setHours(0, 0, 0, 0),
    ended = (id: string, market: string, result: string) =>
      partial<Trade>({ id, market, side: 'long', result, openedAt: now - 7_200_000, closedAt: now - 60_000 }),
    trades = live([ended('one', 'ETH-PERP', '-1.01'), ended('two', 'BTC-PERP', '-40')]),
    reads = partial<Parameters<typeof answered>[0]>({
      now: () => now,
      reach: 0,
      who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
      trades,
      untold: live([]),
      positions: live([]),
    });
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { money } = plug,
    before = told.getMockImplementation()!,
    markets = [
      { market: 'ETH-PERP', booked: '-1.01', made: '-1.01' },
      { market: 'BTC-PERP', booked: '-40', made: '-40' },
    ];
  told.mockImplementation((words) => answered(reads, words));
  Object.assign(own, { money: { ...money, days: () => live([partial<Day>({ at: day, booked: '-41.01', cents: '-41.01', markets })]) } });
  try {
    for (const [words, says_] of [
      ['what did I lose on ETH', 'Your ETH trades lost $1.01 in all'],
      ['how much did I lose on Ethereum?', 'Your ETH trades lost $1.01 in all'],
      ['how am I doing on ETH', 'Your ETH trades lost $1.01 in all'],
      ['what did I lose on ETH this week', 'Your ETH trades lost $1.01 this week'],
    ] as const) {
      await type(words);
      await vi.waitFor(() => expect(says(), words).toContain(says_), { interval: 1 });
      expect(says(), words).not.toContain('41.01');
    }
    await type('what did I lose');
    expect(says()).toContain('Your 2 trades lost $41.01 in the last 7 days');
  } finally {
    told.mockImplementation(before);
    Object.assign(own, { money });
  }
});

// Catches: "Your trades lost $363.84 this week" on the desk and $366.29 on Home, which counts what open trades have cost as well (#20078).
test('"How was my week?" gives Home’s own sum on the desk, and a sum of only the trades that ended says so', async () => {
  const { toldOf } = await import('../glass/stage-told');
  const now = Date.now(),
    day = new Date(now).setHours(0, 0, 0, 0),
    reads = partial<Parameters<typeof answered>[0]>({
      now: () => now,
      reach: 0,
      who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
      trades: live([partial<Trade>({ id: 'one', market: 'ETH-PERP', side: 'long', result: '-1.01', openedAt: day, closedAt: day + 1 })]),
      untold: live([]),
      positions: live([]),
    }),
    booked = partial<Day>({ at: day, closed: '-0.75', funding: '0', fees: '-0.51', booked: '-1.26', cents: '-1.26', won: 0, lost: 1 });
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { money } = plug,
    before = told.getMockImplementation()!;
  let days: Known<readonly Day[]> = { is: 'loading' };
  const tell = new Set<() => void>(),
    feed: Live<readonly Day[]> = { read: () => days, watch: (one) => (tell.add(one), () => tell.delete(one)) };
  told.mockImplementation((words) => answered(reads, words));
  Object.assign(own, { money: { ...money, days: () => feed } });
  try {
    await type('How was my week?');
    // while Home's sum is being read, no other one stands in for it
    expect(says()).toContain('Reading your account…');
    expect(says()).not.toContain('1.01');
    await act(async () => {
      days = { is: 'known', value: [booked], at: now };
      for (const one of tell) one();
    });
    await vi.waitFor(() => expect(says()).toContain('Your trades lost $1.26 this week, costs inside'), { interval: 1 });
    expect(says()).toContain(toldOf(plug, 'How was my week?')!.title);
    expect(says()).not.toContain('1.01');
    await type('How did my trades do in the last 3 days?');
    expect(says()).toContain('Your trades lost $1.26 in the last 3 days, costs inside');
    // Catches: the calendar week on Home and the last 7 days here, for the same words.
    await type('How did my trades do in the last 7 days?');
    expect(says()).toContain('Your trades lost $1.26 in the last 7 days, costs inside');
    expect(says()).toContain(toldOf(plug, 'How did my trades do in the last 7 days?')!.title);
    // Home has no sum to these words, so both tell of the trades that ended, and say what isn't in it
    await type('my trades this week');
    expect(says()).toContain('Your trade lost $1.01 this week');
    expect(says()).toContain('What trades still open have cost is left out');
  } finally {
    told.mockImplementation(before);
    Object.assign(own, { money });
  }
});

// Catches: "I can’t answer that yet" on a fresh desk for the 30 days that Home answers, and for days that only couldn't be read (#22412).
test('a fresh desk reads what was booked for "the last 30 days", and says so while it can’t', async () => {
  await import('../glass/stage-told');
  const now = Date.now(),
    day = new Date(now).setHours(0, 0, 0, 0),
    reads = partial<Parameters<typeof answered>[0]>({
      now: () => now,
      reach: now - 8 * 86_400_000,
      who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
      trades: live([partial<Trade>({ id: 'one', market: 'ETH-PERP', side: 'long', result: '-1.01', openedAt: day, closedAt: day + 1 })]),
      untold: live([]),
      positions: live([]),
    }),
    booked = partial<Day>({ at: day, closed: '7.5', funding: '0', fees: '-0.36', booked: '7.14', cents: '7.14', won: 1, lost: 0 });
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { money } = plug,
    before = told.getMockImplementation()!,
    heard = new Set<() => void>(),
    // as on the real engine: nobody reads it before somebody listens
    feed: Live<readonly Day[]> = {
      read: () => (heard.size ? days : { is: 'loading' }),
      watch: (one) => (heard.add(one), () => heard.delete(one)),
    },
    tell = (next: Known<readonly Day[]>) =>
      act(async () => {
        days = next;
        for (const one of heard) one();
      });
  let days: Known<readonly Day[]> = { is: 'loading' };
  told.mockImplementation((words) => answered(reads, words));
  Object.assign(own, { money: { ...money, days: () => feed } });
  const MONTH = 'how much did I make in the last 30 days',
    WEEK = 'how much did I make in the last 7 days';
  try {
    await type(MONTH);
    await vi.waitFor(() => expect(says()).toContain('Your past trades are still being read'), { interval: 1 });
    await tell({ is: 'known', value: [booked], at: now });
    expect(says()).toContain('Your trades made $7.14 in the last 30 days, costs inside');
    expect(asked(plug, MONTH, false)!.title).toBe('Your trades made $7.14 in the last 30 days, costs inside');
    await type('what was my best week');
    await vi.waitFor(() => expect(says()).toContain('was your best week, +$7.14'), { interval: 1 });
    // and where it can't be read, both say that to both times, and no other sum stands in for it
    await tell({ is: 'unknown', why: 'x' });
    for (const words of [MONTH, WEEK]) {
      await type(words);
      await vi.waitFor(() => expect(says(), words).toContain('Your past trades can’t be read right now'), { interval: 1 });
      expect(says(), words).not.toMatch(/\$|can’t answer/);
      expect(asked(plug, words, false)!.title, words).toBe('Your past trades can’t be read right now');
    }
  } finally {
    told.mockImplementation(before);
    Object.assign(own, { money });
  }
});

const PAST = [
  'What did I earn this week?',
  'How much did I make this week?',
  'Could you tell me what I made this week?',
  'Will you tell me how much I made this week?',
  'Can I see what I made this week?',
  'Can you show me my profit this week?',
  'I want to see my profit this week',
  'Let me know if I made money this week',
  'Did I do better than expected this week?',
  'Did I end up profitable this week?',
  'Am I profitable this week?',
  'How much am I making this week?',
  'How was my week?',
  'my trades this week',
];
const NOT_PAST = [
  'How much am I likely to earn this week?',
  'How much could I potentially earn this week?',
  'How much might I realistically make this week?',
  'Can I end up profitable this week?',
  'How much could I, realistically, make this week?',
  'What is my likely profit this week?',
  'How much do I stand to make this week?',
  'What are my chances of making money this week?',
  'Is it possible for me to make a profit this week?',
  'What might my PnL be this week?',
  'How much do I hope to earn this week?',
  'How much could I’ve made this week?',
  'Could you tell me what I might make this week?',
  'How are my trades likely to do this week?',
  'What’s my target profit this week?',
  'What do I earn this week if ETH rises 10%?',
  'Could this be a winning week for me?',
  'How well could I do this week?',
  'How much might I realistically pay in fees this week?',
  'How much am I likely to pay in funding this week?',
  'What are my likely fees this week?',
  'Can I trade today?',
  'What should I buy this week?',
  'Is my card working today?',
];
// Catches: "Your trade lost $0.53 this week" for "How much will I earn this week?": the past told for what nobody knows yet (#19961).
test('a question about the future is never answered with what was, and one about the past still is', async () => {
  const NOW = new Date(2026, 11, 30, 12).getTime(),
    lost = partial<Trade>({
      id: 'one',
      market: 'ETH-PERP',
      side: 'long',
      closedAt: NOW - 3_600_000,
      openedAt: NOW - 7_200_000,
      result: '-0.53',
    });
  const reads = partial<Parameters<typeof answered>[0]>({
    now: () => NOW,
    reach: 0,
    who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
    trades: live([lost]),
    untold: live([]),
    positions: live([]),
    paid: live([{ at: NOW - 3_600_000, fee: '0.05', why: null, for: 'trading' }]),
    events: live([]),
  });
  const before = told.getMockImplementation()!;
  told.mockImplementation((words) => answered(reads, words));
  try {
    for (const words of [
      'How much will I earn this week?',
      'how much will I make this week',
      'What am I going to earn this week?',
      'How much can I earn this week?',
      'What could I make this week?',
      'How much will I lose next week?',
      'Will I be up this week?',
      'How much will my trades make this week?',
      'How much will I make on ETH this week?',
      'How much can I make on ETH this week?',
      'What will I pay in fees this week?',
    ]) {
      await type(words);
      await vi.waitFor(
        () => expect(says(), words).toMatch(/Nobody (can tell you that|knows what Ethereum will do)|I can’t answer that yet/),
        {
          interval: 1,
        },
      );
      expect(says(), words).not.toMatch(/0\.53|lost|made|in fees/);
    }
    await type('How much will I earn this week?');
    await vi.waitFor(() => expect(says()).toContain('Nobody can tell you that'), { interval: 1 });
    for (const words of PAST) {
      await type(words);
      expect(says(), words).toContain('Your trade lost $0.53 this week');
    }
    for (const words of ['How much did I pay in fees this week?', 'Can I see how much I paid in fees this week?', 'my fees this week']) {
      await type(words);
      expect(says(), words).toContain('−$0.05 in fees this week');
    }
    // a time that is named is no question about what was: neither a sum of trades nor one of fees answers these, whoever draws the answer (#20017)
    expect(answered(reads, 'my week')?.title).toBe('Your trade lost $0.53 this week');
    for (const words of NOT_PAST) expect(answered(reads, words), words).toBeNull();
  } finally {
    told.mockImplementation(before);
  }
});

/** The account behind the search, which can fall silent and come back while an answer stands there. */
async function withAccount(
  run: (put: (is: 'known' | 'old' | 'loading') => Promise<void>, own: { -readonly [K in keyof Plug]: Plug[K] }) => Promise<void>,
) {
  const at = new Date(2026, 11, 24, 14, 30).getTime(),
    heard = new Set<() => void>(),
    own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    before = { ...plug };
  let state: 'known' | 'old' | 'loading' = 'known';
  const nothing: Known<never> = { is: 'unknown', why: 'TEST' },
    unread: Live<never> = { read: () => nothing, watch: () => () => {} };
  const feed = <T,>(value: T): Live<T> => {
    const all = { known: { is: 'known', value, at }, old: { is: 'old', value, at }, loading: { is: 'loading' } } as const;
    return { read: () => all[state], watch: (f) => (heard.add(f), () => void heard.delete(f)) };
  };
  const reads = partial<Parameters<typeof answered>[0]>({
    who: before.who,
    account: feed(partial<Account>({ equity: '1000', withdrawable: '600.5', marginUsed: '399.5' })),
    positions: feed([
      partial<Position>({
        market: 'ETH-PERP',
        side: 'long',
        size: '1',
        leverage: '1',
        value: '2000',
        profit: '-3',
        stop: null,
        guardsRead: 'known',
      }),
    ]),
    orders: before.orders,
    markets: before.markets,
    places: unread,
    mayLeave: unread,
    now: () => at,
  });
  Object.assign(own, {
    account: reads.account,
    positions: reads.positions,
    money: { ...before.money, mayLeave: reads.mayLeave, places: reads.places },
    rest: { ...before.rest, told: (words: string) => answered(reads, words) },
  });
  try {
    await run(
      (is) =>
        act(async () => {
          state = is;
          for (const tell of new Set(heard)) tell();
        }),
      own,
    );
  } finally {
    Object.assign(own, before);
  }
}

// Catches: “I don’t understand that question” on the desk for what Home and Help answer (seen on the beta on 30 Dec 2026), and an amount of before told as of now.
test.each([
  [
    "Why can't I withdraw?",
    /\$600\.50 can leave your trading account.*Behind positions and orders/,
    /What can leave now is being checked.*As it was .*at 14:30/,
  ],
  ['Why can’t I withdraw?', /\$600\.50 can leave your trading account/, /What can leave now is being checked/],
  ['How much can I withdraw?', /\$600\.50 can leave your trading account/, /What can leave now is being checked/],
  ['Why cant I withdraw my money?', /\$600\.50 can leave your trading account/, /What can leave now is being checked/],
  ['How much leverage do I use?', /Your trades are worth 2\.0 times what lies in trading/, /Your current risk can’t be confirmed/],
  ['What is my leverage?', /Your trades are worth 2\.0 times what lies in trading/, /Your current risk can’t be confirmed/],
])('%s is answered in the desk’s search, as of now or not at all', async (text, fresh, old) => {
  await import('../glass/stage-told');
  for (const on of [false, true]) {
    asksItself = on;
    await withAccount(async (put, own) => {
      await type(text);
      await vi.waitFor(() => expect(says()).toMatch(fresh), { interval: 1 });
      expect(says()).not.toMatch(/don’t understand|No matches/);
      // and Home says the same
      expect(says()).toContain(asked(own, text, false)!.title);
      // nothing in the sentence can become an order or a withdrawal
      expect(document.querySelectorAll('.inkbody [role=option]')).toHaveLength(0);
      await put('old');
      expect(says()).toMatch(old);
      expect(says()).not.toMatch(fresh);
      await put('known');
      expect(says()).toMatch(fresh);
      await put('loading');
      expect(says()).not.toMatch(fresh);
      expect(says()).not.toMatch(/don’t understand|\$|\d×/);
    });
    await act(async () => root.unmount());
    root = createRoot(document.getElementById('root')!);
  }
});

// Catches: "Behind your open positions +$1,493.02" in green, as if money that is held had been won (#22186).
test('what can leave and what is held stand without a plus and without the colour of a profit', async () => {
  await withAccount(async () => {
    await type('how much can i withdraw');
    expect(says()).toMatch(/Behind positions and orders\s*\$399\.50/);
    expect(says()).not.toContain('+');
    expect(document.querySelectorAll('.inkAnswer :is(.pos, .neg)')).toHaveLength(0);
  });
});

// Catches: today's available cash presented as the amount withdrawn earlier.
test('past withdrawals lead to Activity on Home and the desk, never to an available amount or an order', async () => {
  await import('../glass/stage-told');
  await withAccount(async (_, own) => {
    for (const text of ['How much did I withdraw?', 'What have I withdrawn this week?', 'Show my last withdrawal']) {
      await type(text);
      await vi.waitFor(() => expect(says()).toMatch(/Past withdrawals.*Open Activity.*Money/));
      expect(says()).not.toMatch(/600|can leave/);
      expect(asked(own, text, false)).toMatchObject({ title: 'Past withdrawals', go: { to: 'journal' } });
      expect(document.querySelectorAll('.inkbody [role=option]')).toHaveLength(0);
    }
  });
});

// Catches: "Your trades are worth 2.0 times what lies in trading" told of somebody else's account, on the desk that shows it.
test('neither question is answered on the desk of an account that is only looked at', async () => {
  await import('../glass/stage-told');
  await withAccount(async (_, own) => {
    // that desk has their trades and their balance, and no answers of its own
    Object.assign(own, { mode: 'watching', rest: undefined, money: undefined });
    for (const on of [false, true]) {
      asksItself = on;
      for (const text of ['Why can’t I withdraw?', 'What is my leverage?']) {
        await type(text);
        expect(says(), text).toMatch(/I can’t answer that yet|don’t understand|needs your|only/);
        expect(says(), text).not.toMatch(/600|2\.0 times/);
      }
    }
  });
});

// Catches: "pay myself" on the desk that lists rooms while a win waits, another amount than its button, or an offer where nothing is left to pay.
test('"pay myself" finds the newest win that still pays, and opens the review of that amount', async () => {
  go.mockClear();
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { mode, money, trades, spend, payPlan } = plug,
    now = Date.now(),
    ended = (id: string, result: string, ago: number) =>
      partial<Trade>({ id, market: 'ETH-PERP', side: 'long', result, openedAt: now - 7_200_000, closedAt: now - ago }),
    bill = { id: 'r', name: 'Rent', amount: '800', dueAt: '2027-01-12T00:00:00.000Z', stage: 'waiting' };
  const has = (all: readonly Trade[]) =>
    Object.assign(own, {
      mode: 'practice',
      trades: live(all),
      payPlan: live({ weekly: true, rule: null, moves: [], bills: [bill] }),
      spend: {
        trading: live({ most: '9000', fee: '1', to: 'spending' }),
        now: live({ parts: [{ pocket: 'spending', amount: '0' }] }),
      },
      money: {
        ...money,
        trades: live(all),
        moves: live([]),
        ways: live([{ from: 'trading', to: 'spending', asset: 'USDC', least: '2' }]),
      },
    });
  try {
    has([ended('loss', '-40', 1000), ended('win', '1085.189', 2000), ended('older', '300', 3000)]);
    await type('pay myself');
    await vi.waitFor(() => expect(says()).toContain('$1,084.18. Covers Rent, $800.00, and leaves you $284.18'), { interval: 1 });
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('[role=option]')].find((b) => b.textContent!.startsWith('Pay myself'))!.click(),
    );
    expect(go.mock.calls).toEqual([['money', undefined, 'safe:spending:1085.18']]);
    has([ended('loss', '-40', 1000)]);
    await type('pay myself');
    expect(says()).not.toContain('Covers');
    expect([...document.querySelectorAll('[role=option]')].some((b) => b.textContent!.startsWith('Pay myself'))).toBe(false);
  } finally {
    Object.assign(own, { mode, money, trades, spend, payPlan });
  }
});

// Catches: a page of the manual in the place of an answer, because its words are the ones somebody asks with.
test('the desk’s own answer stands above a page of the manual with the same words', async () => {
  await import('../glass/stage-told');
  await bringManual();
  await type('worst case');
  await vi.waitFor(() => expect(says()).toContain('You have no open trade that can lose'), { interval: 1 });
  expect(says().indexOf('Ask about your own account')).toBeGreaterThan(says().indexOf('no open trade'));
  await type('everything you can do');
  await vi.waitFor(() => expect(says()).toContain('Home, and what happened'), { interval: 1 });
  expect(says()).not.toMatch(/No matches|don’t understand/);
});
