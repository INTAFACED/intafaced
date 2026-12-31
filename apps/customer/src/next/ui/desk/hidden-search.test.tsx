// @vitest-environment happy-dom
/** The desk's search while amounts are hidden: every kind of row, and what stands under a sentence before Enter. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openVeil } from '../../base/veil';
import type { Account, Draft, Holding, Known, Live, Market, Order, Plug, Position, Preview, Quote, Trade, Who } from '../../plug';
import type { AccountPicture } from '../../base/command/account-picture';
import type { Alert, Asset, MarketsPart } from '../../plug/markets';
import type { Activity, Line, Money, MoneyPreview, Move, Sums } from '../../plug/money';
import type { Rest, Rules, Told } from '../../plug/rest';
import type { WaitLook, Waits } from '../../plug/waits';
import { Commands, useDeskReader } from './Commands';
import { cash, Engine, Shell } from './core';
import { Picture } from '../safe/picture';

let quickLook: Market | undefined;
vi.mock('./ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => quickLook }));
vi.mock('./chart', () => ({ chartPart: { first: {} }, Spark: () => null, STUDIES: [], useBars: () => [{ is: 'loading' }] }));
vi.mock('./boxes/Boxes', () => ({ parts: [], useBench: () => ({ store: {}, hand: {} }), useDesk: () => DESK }));
const DESK = vi.hoisted(() => ({ desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null }));
vi.mock('./boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: Date.now() };
  return { read: () => known, watch: () => () => {} };
};
const market = (base: string, name: string) =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    quote: 'USDC',
    name,
    kind: 'perp',
    group: 'crypto',
    open: true,
    priceStep: () => '0.01',
    sizeStep: '0.01',
  });
/** "AI" is written like a word, so nothing but the row itself says that the figure beside it is a size. */
const markets = [market('SOL', 'Solana'), market('AI', 'Sleepless')];
const position = (base: string, size: string) =>
  partial<Position>({
    market: `${base}-PERP`,
    side: 'long',
    size,
    value: '1334.55',
    entry: '79.41',
    mark: '79.32',
    profit: '-0.79',
    leverage: '1',
    liquidation: '40.05',
    guards: [],
    guardsRead: 'known',
    openedAt: 1,
  });
const order = (id: string, more: Partial<Order>) =>
  partial<Order>({ id, market: 'SOL-PERP', side: 'buy', kind: 'limit', price: '71.25', trigger: null, size: '4.25', filled: '0', ...more });
const stand = { equity: '10011.22', free: '9994.57', marginUsed: '16.65' };
const CLOSE: Draft = { do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' };
const DRAFTS: Record<string, Draft> = {
  'close sol': CLOSE,
  'close half of sol': { ...CLOSE, share: '0.5' },
  'close ai': { ...CLOSE, market: 'AI-PERP' },
  'close everything': { do: 'close all' },
  'long sol $613': {
    do: 'open',
    market: 'SOL-PERP',
    side: 'long',
    size: { in: 'quote', amount: '613' },
    kind: 'market',
    stop: '75.15',
    target: 'none',
  } as Draft,
  'change sol order size 4.25': { do: 'change order', orderId: 'o1', price: '70.5', size: '4.25' },
};
const closes: Preview = partial<Preview>({
  effect: 'closes',
  size: '16.83',
  value: '1334.55',
  fee: '0.4998',
  margin: '0',
  price: '79.32',
  worst: '75',
  problems: [],
  before: stand,
  after: stand,
});
const opens: Preview = {
  ...closes,
  effect: 'opens',
  size: '7.72',
  exits: { stop: '75.15', target: null },
  ifStop: '-33.18',
  problems: [{ field: 'size', words: 'You have 9,994.57 USDC free.', weight: 'warns' }],
} as Preview;
const look: WaitLook = {
  ask: null,
  words: 'SOL falls to 71.25',
  act: 'close it',
  market: 'SOL-PERP',
  when: { is: 'touch', way: 'down', price: '71.25' } as never,
  does: { ...closes, earns: { amount: '-136.90' } } as Preview,
  effect: 'Closes 16.83 SOL at 71.25 and brings −136.90 USDC.',
  leaves: true,
  warns: 'A stop on 8.41 SOL comes first.',
  problem: null,
  next: [],
  until: 0,
  closes: null,
};
const told: Told = {
  title: '−$7.25 in fees this week',
  lines: [{ words: 'Fees', amount: '-7.25' }],
  go: null,
  topic: null,
  about: { kind: 'something else', id: null },
};
const plug = partial<Plug>({
  mode: 'test',
  who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
  markets: live(markets),
  positions: live([position('SOL', '16.83'), position('AI', '523.11')]),
  orders: live([
    order('o1', {}),
    order('o2', { kind: 'market', price: null, size: '5.17' }),
    order('o3', { kind: 'stop', role: 'stop', price: null, trigger: '75.15', size: '8.41', side: 'sell' }),
  ]),
  trades: live([
    partial<Trade>({
      id: 't1',
      market: 'SOL-PERP',
      side: 'long',
      size: '16.83',
      entry: '78.91',
      exit: '78.86',
      result: '-0.76',
      ended: 'by hand',
      closedAt: 1,
    }),
  ]),
  dangers: live([
    { kind: 'no stop', words: 'SOL long has no stop for 16.83 SOL', cost: '1334.55', fix: null, market: 'SOL-PERP' } as never,
  ]),
  holds: live([]),
  events: live([]),
  holdings: live([partial<Holding>({ asset: 'SOL', name: 'Solana', amount: '3.217', price: '79.32', value: '255.17', where: 'wallet' })]),
  account: live(partial<Account>({ ...stand, inTrading: '10011.22' })),
  watchlist: { ...live([]), set: () => undefined },
  quotes: live({}),
  quote: () => live(partial<Quote>({ mark: '79.32', change24h: '0.0123' })),
  book: () => live({ bids: [], asks: [] }),
  money: partial<Money>({
    gaps: live([]),
    places: live([]),
    ways: live([]),
    people: live([{ id: 'p1', name: 'Mara', address: `0x${'ab'.repeat(20)}`, times: 1 } as never]),
    statements: live([]),
    mayLeave: live('0'),
    moves: live([
      partial<Move>({
        id: 'm1',
        kind: 'move',
        asset: 'USDC',
        amount: '122.5',
        startedAt: 1,
        endedAt: null,
        now: { words: 'on its way' } as never,
      }),
    ]),
    preview: () => partial<MoneyPreview>({ problems: [], amount: '122.5', fee: '1.05', arrives: '121.45', takes: 60 }),
  }),
  rest: partial<Rest>({
    told: (words: string) => (/pay in fees/.test(words) ? told : null),
    paid: live([]),
    uncounted: () => null,
    find: () => [],
    asks: live([]),
    rules: live(
      partial<Rules>({
        dayLoss: { now: null } as never,
        pause: { now: null } as never,
        count: { now: null } as never,
        today: { lost: '0' } as never,
      }),
    ) as never,
  }),
  daily: partial<MarketsPart>({
    assets: live([]),
    asset: () => live(null) as never,
    find: () => [],
    alerts: {
      ...live([partial<Alert>({ id: 'a1', market: 'SOL-PERP', price: '71.25', way: 'down', state: 'waits', note: null } as never)]),
      ways: live([]),
    } as never,
    lists: live([]) as never,
    inbox: live([]) as never,
  }),
  waits: partial<Waits>({ ...live([]), look: (text: string) => (text.startsWith('if sol') ? look : null) }),
  whatIf: (move: Readonly<Record<string, string>>) =>
    ({
      equity: '9877.77',
      change: '-133.45',
      openProfit: '-133.45',
      free: null,
      positions: Object.keys(move).map((id) => ({ market: id, profit: '-133.45', ends: null })),
    }) as never,
  say: (line) => ({ draft: DRAFTS[line] ?? null, parts: [], problems: [], next: [] }),
  preview: (draft) => (draft.do === 'open' ? opens : closes),
});
const shell = { market: 'SOL-PERP', connected: true, popup: () => {}, go: () => {}, review: () => {}, tell: () => {} } as never;
const Desk = ({ text }: { text: string }) => <Commands initial={text} {...useDeskReader()} />;

/** What is theirs: what they have, made, lost, pay or would have left, and the size of their trades and orders. */
const OWN =
  /day limit \d| 500|16\.83|523\.11|4\.25|5\.17|8\.41|7\.72|3\.217|0\.79|0\.76|0\.50|7\.25|33\.18|133\.45|136\.90|158\.97|25\.52|122\.50?|1\.05|121\.45|255\.17|1,334\.55|9,994\.57|10,011\.22|9,877\.77/;

let root: Root,
  hidden = false,
  tell: () => void = () => {},
  lift: () => void;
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
const hide = (on: boolean) =>
  act(async () => {
    hidden = on;
    tell();
  });
const SAID = ['aria-label', 'aria-valuetext', 'title', 'placeholder'];
/** Everything somebody beside them could read, or hear from a screen reader. What stands typed in the field is no part of it. */
const seen = (): string =>
  [document.body, ...document.body.querySelectorAll('*')]
    .flatMap((one) => [...(one === document.body ? [one.textContent ?? ''] : []), ...SAID.flatMap((name) => one.getAttribute(name) ?? [])])
    .join('\n');
const field = () => document.querySelector<HTMLInputElement>('input[role=combobox]')!;

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  hidden = false;
  lift = openVeil({ read: () => hidden, watch: (f) => ((tell = f), () => undefined) });
});
afterEach(async () => {
  quickLook = undefined;
  lift();
  await act(async () => root.unmount());
});

test('the exact price and its click follow the selected listing before and after quick look', async () => {
  const future = market('ETH', 'Ethereum');
  const coin: Market = { ...future, id: 'ETH-USDC', kind: 'spot' };
  const list = vi.spyOn(plug.markets, 'read').mockImplementation(live([...markets, future, coin]).read);
  const quotes = vi.spyOn(plug, 'quote').mockImplementation((id) => live(partial<Quote>({ mark: id === coin.id ? '3123.45' : '3100.00' })));
  const go = vi.spyOn(shell as { go: (room: string, id: string) => void }, 'go');
  try {
    await hide(true);
    await type('eth');
    const card = () => document.querySelector<HTMLButtonElement>('.pricecard')!;
    expect(card().textContent).toContain('Perpetual');
    await act(async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.querySelector('[aria-selected=true] .k-title')?.textContent).toBe('ETH coin');
    expect(card().textContent).toContain('Spot');
    expect(card().textContent).toContain('3,123.45');
    const selected = card();
    quickLook = coin;
    await type('eth');
    expect(card()).toBe(selected);
    expect(seen()).not.toMatch(OWN);
    await act(async () => card().click());
    expect(go).toHaveBeenCalledWith('desk', coin.id);
  } finally {
    list.mockRestore();
    quotes.mockRestore();
    go.mockRestore();
  }
});

// Catches the exact quote vanishing when the delayed chart arrives, including when it arrives before the last letter.
test('the matching quick look keeps the public price and its selected range while balances stay hidden', async () => {
  await hide(true);
  await type('sol');
  const card = () => document.querySelector('.pricecard');
  const original = card();
  expect(original?.textContent).toContain('79.32');
  const week = () => [...document.querySelectorAll<HTMLButtonElement>('.tabs button')].find((b) => b.textContent === '1W')!;
  await act(async () => week().click());
  quickLook = markets[0];
  await type('sol');
  expect(card()).toBe(original);
  expect(week().getAttribute('aria-pressed')).toBe('true');
  expect(seen()).not.toMatch(OWN);
  quickLook = markets[1];
  await type('sol');
  expect(card()).toBeNull();
  await type('ai');
  expect(card()?.textContent).toContain('Sleepless');
  expect(seen()).not.toMatch(OWN);
});

/** What is asked, what of theirs stands there with amounts shown, and what stays to be read with them hidden. */
const KINDS: readonly (readonly [kind: string, asked: string, own: readonly string[], stays: readonly string[]])[] = [
  ['past trade', 'last trade', ['−0.76'], ['78.91 to 78.86']],
  ['open trade', 'my trades', ['16.83 SOL', '−0.79'], ['SOL long']],
  ['open trade in a coin written like a word', 'my trades', ['523.11 AI'], ['AI long']],
  ['order with a price', 'sol order', ['4.25 at 71.25'], ['at 71.25', 'SOL buy order']],
  ['order without a price', 'sol order', ['5.17'], []],
  ['stop order', 'sol order', ['8.41 at 75.15'], ['at 75.15']],
  ['danger', 'what can hurt me', ['16.83 SOL'], ['has no stop']],
  ['alert', 'sol alert', [], ['71.25']],
  ['size of a trade', 'sol size', ['16.83 SOL'], []],
  ['size of a trade in a coin written like a word', 'ai size', ['523.11 AI'], ['Size of your AI long']],
  ['what it made', 'sol profit', ['0.79'], []],
  ['what a fall does to it', 'what if sol falls 10%', ['133.45'], ['10%']],
  ['what a fall does to everything', 'what if everything falls 10%', ['$158.97', '$133.45', '$25.52'], ['10%']],
  ['opening', 'long sol $613', ['7.72', '$33.18', '$0.50', '$9,994.57'], ['75.15']],
  ['closing', 'close sol', ['16.83', '$0.50', '$9,994.57'], ['Close SOL']],
  ['closing in a coin written like a word', 'close ai', ['16.83', '$0.50'], ['Close AI']],
  ['half', 'close half of sol', ['16.83', '$0.50'], ['Close half of SOL']],
  ['everything', 'close everything', ['$0.50', '$9,994.57'], ['Close everything']],
  ['change of an order', 'change sol order size 4.25', ['size 4.25'], ['price 70.5']],
  ['order that waits', 'if sol falls to 71.25 close it', ['16.83', '$136.90', '$0.50', '8.41 SOL'], ['71.25']],
  ['sending', 'send 122.5 to mara', ['122.50', '1.05', '121.45'], ['Mara']],
  ['moving', 'move 122.5 to trading', ['122.50', '1.05', '121.45'], ['to trading']],
  ['money on its way', 'transfer on its way', ['$122.50'], ['on its way']],
  ['day limit', 'day limit', ['day limit 500', ' 500Tab'], ['5% of your account']],
  ['answer', 'what did I pay in fees this week?', ['−$7.25'], ['in fees this week']],
];

// Catches: "SOL long −0.79", "789.00 to 789.18 −0.76" and "Available after $9,994.57" read by somebody beside a person who hid their amounts (#19808).
test.each(KINDS)('%s: "%s" shows no amount of theirs while amounts are hidden', async (_, asked, own, stays) => {
  await type(asked);
  const open = seen();
  for (const x of [...own, ...stays]) expect(open).toContain(x);
  await hide(true);
  for (const menu of [false, true]) {
    if (menu) {
      const actions = [...document.querySelectorAll<HTMLButtonElement>('.commandFoot button')].find((b) =>
        b.textContent?.startsWith('Actions'),
      );
      if (!actions) break;
      await act(async () => actions.click());
      expect(document.querySelector('.inkmenu')).toBeTruthy();
    }
    expect(seen()).not.toMatch(OWN);
    for (const x of stays) expect(seen()).toContain(x);
  }
  expect(field().value).toBe(asked);
  await hide(false);
  for (const x of [...own, ...stays]) expect(seen()).toContain(x);
});

// Catches: what the last trade in one coin made, and what the open one makes, read beside a person who hid their amounts (#19840).
test('the last trade in one coin shows no amount of theirs while amounts are hidden', async () => {
  await import('../glass/stage-told');
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { daily } = plug,
    sol = partial<Asset>({ id: 'SOL', symbol: 'SOL', name: 'Solana', group: 'crypto', main: 'SOL-PERP', markets: ['SOL-PERP'] });
  own.daily = { ...daily!, assets: live([sol]), asset: () => live(sol) };
  try {
    await type('my last sol trade');
    await vi.waitFor(() => expect(seen()).toContain('Your last trade: SOL long, −$0.76'), { interval: 1 });
    expect(seen()).toContain('−$0.79');
    await hide(true);
    expect(seen()).not.toMatch(OWN);
    expect(seen()).not.toMatch(/0\.7[69]/);
    for (const x of ['Your last trade: SOL long', 'still open']) expect(seen()).toContain(x);
  } finally {
    own.daily = daily!;
  }
});

// Catches: how much of a coin was bought, read beside a person who hid their amounts (#19850).
test('when a coin was bought shows no amount of theirs while amounts are hidden', async () => {
  await import('../glass/stage-told');
  const own = plug as { -readonly [K in keyof Plug]: Plug[K] },
    { daily, money } = plug,
    sol = partial<Asset>({ id: 'SOL', symbol: 'SOL', name: 'Solana', group: 'crypto', main: 'SOL-PERP', markets: ['SOL-PERP'] }),
    line = partial<Line>({ id: 'l', at: Date.now(), what: 'trade', words: 'SOL-PERP bought', more: '16.83 at 78.9', market: 'SOL-PERP' }),
    read = live(partial<Activity>({ lines: [line], sums: partial<Sums>({}), gaps: [], more: false }));
  own.daily = { ...daily!, assets: live([sol]), asset: () => live(sol) };
  own.money = { ...money!, activity: () => ({ ...read, older: () => Promise.resolve(false) }) };
  try {
    await type('when did i buy sol');
    await vi.waitFor(() => expect(seen()).toContain('SOL bought 16.83 at 78.9'), { interval: 1 });
    await hide(true);
    expect(seen()).not.toContain('16.83');
    expect(seen()).toContain('SOL bought');
  } finally {
    own.daily = daily!;
    own.money = money!;
  }
});

// The drawn answer to "Am I safe?" stands in the search too, and writes its figures with the desk's own ink.
test('the drawn answer about the whole account shows no amount of theirs while amounts are hidden', async () => {
  const of: AccountPicture = {
    of: 'move',
    now: '10011.22',
    after: '9877.77',
    change: '-133.45',
    says: 'Then',
    unsaid: 'Not known',
    reading: false,
    parts: [{ key: 'SOL-PERP', name: 'SOL', makes: '-133.45', at: null }],
    rows: [
      {
        market: 'SOL-PERP',
        name: 'SOL',
        side: 'long',
        leverage: '1',
        now: '79.32',
        there: '71.39',
        goes: '0.1',
        makes: '-133.45',
        at: 'open',
        cover: 'none',
        stop: null,
        away: null,
        move: null,
        room: null,
        liquidation: null,
        never: true,
        leads: false,
      },
    ],
  };
  await act(async () => root.render(<Picture of={of} ink={{ cash, price: (_, x) => x, far: () => '1.3%' }} />));
  for (const x of ['$10,011.22', '$9,877.77', '−$133.45', '79.32']) expect(seen()).toContain(x);
  await hide(true);
  expect(seen()).not.toMatch(OWN);
  for (const x of ['79.32', '71.39', '1.3%']) expect(seen()).toContain(x);
});

// Catches: right-clicking another market while amounts are hidden still offering the first row's trade.
test('the action menu targets the position that was right-clicked with amounts hidden', async () => {
  await type('');
  await hide(true);
  const choices = Array.from(document.querySelectorAll<HTMLElement>('[role=option]'));
  const other = choices.find((e) => e.getAttribute('aria-selected') === 'false' && /AI/.test(e.textContent ?? ''));
  expect(other).toBeDefined();
  await act(async () => {
    other!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  const menu = document.querySelector('.inkmenu')!;
  expect(menu.textContent).toContain('Open AI');
  expect(menu.textContent).toContain('Close half');
  expect(menu.textContent).not.toContain('Open SOL');
  expect(seen()).not.toMatch(OWN);
});
