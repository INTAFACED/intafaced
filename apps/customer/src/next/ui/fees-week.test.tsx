// @vitest-environment happy-dom
/** "Fees this week", typed on Home, on the desk and on the phone: the three real searches over one account. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { cell, type Cell } from '../live/cell.ts';
import { answersFrom } from '../live/rest/index.ts';
import { dec } from '../../data/decimal.ts';
import { resultsBaseOf, rowsOf } from '../live/money/activity.ts';
import { cost, fill, hash, none as nothing, passed } from '../live/money/month.testkit.ts';
import { movedOf } from '../live/money/moved.ts';
import type { Paid } from '../plug/rest.ts';
import { feesIn } from '../live/rest/fees.ts';
import type { ToldReads } from '../live/rest/reads.ts';
import { createSoldLine, createStopSold } from '../live/lines/sold.ts';
import { createComing } from '../live/say/coming.ts';
import * as whole from '../live/say/whole.ts';
import type { Account, Change, Event, Known, Market, Plug, Position, Preview, Quote, Trade, Who } from '../plug.ts';
import type { Asset, MarketsPart } from '../plug/markets.ts';
import type { Money, Results } from '../plug/money.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Line } from './sheet/moment.ts';
import { Commands, useDeskReader } from './desk/Commands.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Found, Palette, useCommand } from './glass/palette.tsx';
import { Dock, findsHere } from './phone/dock.tsx';

// `answersFrom` answers from what it is handed. The app's own readers beside it bring the exchange, the wallet and the services along, and nothing here asks
// them: they stay out, and one that is asked after all has no such export and fails the test.
vi.mock('../live/account.ts', () => ({ whose: {} }));
vi.mock('../live/market.ts', () => ({}));
vi.mock('../live/money/index.ts', () => ({}));
vi.mock('../live/money/lists.ts', () => ({}));
vi.mock('../live/money/rooms.ts', () => ({}));
vi.mock('../live/money/then.ts', () => ({}));
vi.mock('../live/trades.ts', () => ({}));
vi.mock('./phone/lens.tsx', () => ({ Lens: () => null }));
/** What waits for the next picture. The phone answers a letter right after the picture in which it stands: phone/dock.test.tsx has the time between. */
const afterPicture = vi.hoisted(() => [] as (() => void)[]);
vi.mock('../base/free.ts', async (real) => ({
  ...(await real<typeof import('../base/free.ts')>()),
  afterNextPicture: (go: () => void) => void afterPicture.push(go),
}));
vi.mock('./desk/ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
const DESK = vi.hoisted(() => ({ desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null }));
vi.mock('./desk/boxes/Boxes', () => ({ parts: [], useBench: () => ({ store: {}, hand: {} }), useDesk: () => DESK }));
vi.mock('./desk/boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The phone's search comes after its dock. How the two wait for each other: phone/dock.test.tsx.
beforeAll(findsHere);
// What the line finds comes a moment after the page. Here it is there already; before that is `glass/palette.test.tsx`.
beforeAll(() => Found.prefetch());

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
// a Tuesday, by this machine's own clock
const NOW = new Date(2026, 11, 22, 15).getTime(),
  DAY = 86_400_000,
  [monday, thursday] = [NOW - DAY, NOW - 5 * DAY];

const bitcoin = partial<Asset>({
  id: 'BTC',
  symbol: 'BTC',
  name: 'Bitcoin',
  group: 'crypto',
  main: 'BTC-PERP',
  markets: ['BTC-PERP'],
  own: null,
});

let paid: Cell<readonly Paid[]>, events: Cell<readonly Event[]>, plug: Plug;
let box: HTMLDivElement, root: Root;
/** The exchange answers: 7.25 of fees and 1.50 of funding since Monday, and more of both the Thursday before. */
const arrives = (): void => {
  const funding = (at: number, amount: string) => partial<Event>({ what: 'funding', at, amount });
  paid.set(
    known([
      { at: monday, for: 'trading', fee: '7.25', why: null },
      { at: thursday, for: 'trading', fee: '100', why: null },
    ]),
  );
  events.set(known([funding(monday, '-1.5'), funding(thursday, '-20')]));
};
beforeEach(() => {
  [paid, events] = [cell<readonly Paid[]>(), cell<readonly Event[]>()];
  const none = cell(known([])),
    who = cell<Who>(known({ as: 'person', name: null, blocked: null }));
  plug = partial<Plug>({
    mode: 'test',
    who,
    rest: answersFrom(
      partial<ToldReads>({
        who,
        positions: none,
        account: cell<Account>(),
        moves: none,
        past: none,
        paid,
        events,
        reach: NOW - 7 * DAY,
        now: () => NOW,
      }),
      () => whole,
    ),
    events,
    markets: cell(
      known([
        partial<Market>({
          id: 'ETH-PERP',
          base: 'ETH',
          quote: 'USDC',
          name: 'Ethereum',
          kind: 'perp',
          group: 'crypto',
          open: true,
          sizeStep: '0.01',
        }),
      ]),
    ),
    positions: none,
    orders: none,
    dangers: none,
    holdings: none,
    holds: none,
    watchlist: { ...none, set: () => {} },
    quotes: cell(known({})),
    account: cell<Account>(),
    quote: () => cell<Quote>(),
    book: () => cell(known({ bids: [], asks: [] })),
    fees: () => cell(known('-107.25')),
    money: partial<Money>({
      results: () => cell(known(partial<Results>({ funding: '-21.5' }))),
      moves: none,
      gaps: none,
      mayLeave: cell(known('0')),
      ways: none,
      statements: none,
      people: none,
    }),
    daily: partial<MarketsPart>({
      assets: cell(known([bitcoin])),
      asset: () => cell(known(bitcoin)),
      swap: () => partial<NonNullable<ReturnType<MarketsPart['swap']>>>({ fee: '0.7' }),
      find: () => [],
      alerts: { ...none, ways: none } as never,
      lists: none as never,
      inbox: none as never,
    }),
    change: () => cell<Change>(),
    preview: () => partial<Preview>({ fee: '0.45' }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
  });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const opened = vi.fn();
beforeEach(() => {
  opened.mockClear();
});
function Home(): JSX.Element {
  const cmd = useCommand({ plug, go: opened, room: () => {}, here: () => null });
  return <Palette plug={plug} go={opened} cmd={cmd} home reviewing={false} />;
}
const DeskSearch = (): JSX.Element => <Commands initial="" {...useDeskReader()} />;
const shell = {
  market: 'ETH-PERP',
  connected: true,
  popup: (modal: unknown) => {
    if (modal && typeof modal === 'object' && 'edit' in modal) opened(modal);
  },
  go: () => {},
  review: opened,
  tell: () => {},
} as never;
const SCREENS: Readonly<Record<string, () => JSX.Element>> = {
  Home: () => <Home />,
  phone: () => (
    <Dock plug={plug} open={opened} under={false} covered={false} here={null} room="home" visit={() => {}} box={{ current: box }} />
  ),
  desk: () => (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell}>
        <DeskSearch />
      </Shell.Provider>
    </Engine.Provider>
  ),
};
function on(screen: string, line = new Line()): (text: string) => void {
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({ line }) })}>
        {SCREENS[screen]!()}
      </HouseIs.Provider>,
    ),
  );
  const field = document.querySelector<HTMLInputElement>('[role=combobox], .inksearch input')!;
  return (text) => {
    act(() => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => afterPicture.splice(0).forEach((go) => go()));
  };
}
/** Everything the search says, its own field aside. */
const says = (): string => (document.querySelector('.inkbody, .found')?.textContent ?? '').replaceAll('\u2060', '');

// Catches: "fees this week" understood by nobody, on any of the three, because only a whole question was heard; and "Reading…" for good, because
// nothing there listened for what was paid.
test.each(['Home', 'desk', 'phone'])('on the %s "fees this week" is what was paid since Monday, and comes by itself', (screen) => {
  const type = on(screen);
  type('fees this week');
  expect(says()).toContain('Reading your account…');
  act(arrives);
  expect(says()).toContain('−$7.25 in fees this week');
  expect(says()).toMatch(/Funding−\$1\.50/);
  for (const text of ['fees this week?', 'my fees this week', 'My fees this week ?', 'what did I pay in fees this week?']) {
    type(text);
    expect(says(), text).toContain('−$7.25 in fees this week');
  }
  for (const text of ['funding this week', 'funding this week?', 'my funding this week']) {
    type(text);
    expect(says(), text).toContain('−$1.50 in funding this week');
  }
  // the week before lies further back than this answer reads, and says so
  for (const text of ['fees last week', 'funding last week']) {
    type(text);
    expect(says(), text).toContain('I can’t say what you paid then');
    expect(says(), text).not.toMatch(/\$\d/);
  }
});

// Catches: the first question asked right after opening told "I can’t answer that yet" or "I can’t say what you paid then", because what answers it is still on
// its way; and the same for good after a failed fetch (#19851).
test.each(['Home', 'desk', 'phone'])(
  'on the %s a question before its answers are here says that it reads, and is answered once they are',
  async (screen) => {
    const tries: { come(): void; fail(): void }[] = [],
      coming = createComing(
        () => new Promise((come, fail) => tries.push({ come: () => come(whole), fail: () => fail(new Error('offline')) })),
      ),
      reads = partial<ToldReads>({
        who: plug.who,
        positions: plug.positions,
        account: plug.account,
        moves: cell(known([])),
        past: cell(known([])),
        paid,
        events,
        reach: NOW - 7 * DAY,
        now: () => NOW,
      });
    plug.rest = { ...plug.rest!, ...answersFrom(reads, coming.came.read), answers: coming.answers };
    const stop = coming.start();
    try {
      const type = on(screen);
      act(arrives);
      for (const text of ['fees this week', 'what did I pay in fees this week?', 'fees this week']) {
        type(text);
        expect(says(), text).toContain('Reading your account…');
        expect(says(), text).not.toMatch(/can’t|\$\d/);
      }
      expect(tries).toHaveLength(1);
      await act(async () => tries[0]!.fail());
      expect(says()).toContain('A part of the app didn’t load');
      expect(says()).toContain('The next letter tries again.');
      expect(says()).not.toContain('Reading');
      // nobody asks again by themselves, and the next letter does
      expect(tries).toHaveLength(1);
      type('what did I pay in fees this week?');
      expect(tries).toHaveLength(2);
      expect(says()).toContain('Reading your account…');
      // no letter more: it comes by itself
      await act(async () => tries[1]!.come());
      expect(says()).toContain('−$7.25 in fees this week');
    } finally {
      stop();
    }
  },
);

// Catches: the short words taking what the row counts back from now, so that "fees 7d" gets two sums or another one.
test.each(['Home', 'desk', 'phone'])('on the %s the last 7 and 30 days stay with the row', (screen) => {
  const type = on(screen);
  act(arrives);
  for (const [text, sum] of [
    ['fees 7d', '107.25'],
    ['fees last 7 days', '107.25'],
    ['fees 30d', '107.25'],
    ['funding 7d', '21.50'],
    ['funding 30d', '21.50'],
  ] as const) {
    type(text);
    // the phone writes the row as "−107.25 USDC", the other two as "−$107.25"
    expect(says(), text).toMatch(new RegExp(`−\\$?${sum}`));
    expect(says(), text).not.toContain('From your own account');
  }
  type('what did I pay in fees in the last 7 days?');
  expect(says()).toContain('−$107.25 in fees in the last 7 days');
  expect(says()).not.toContain('Fees in the last 7 days');
});

/** Since Monday: a futures trade, a coin whose fee is taken in it, 50 moved into trading with a fee of the network, and a withdrawal. */
function week(ethereum: string | null) {
  const at = (hours: number) => ({ at: monday + hours * 3_600_000 }),
    filled = (hours: number) => ({ builderFee: '0', filledAt: new Date(at(hours).at).toISOString() }),
    asked = new Date(at(5).at).toISOString();
  const moved = movedOf({
    ...nothing,
    fills: [
      { ...fill('BTC-PERP', 'sell', '0.01', '92000', 1, '0.31', '0.104'), ...filled(1) },
      { ...fill('ETH-USDC', 'buy', '0.01', '3000', 2, null, '0.00002'), ...filled(2), feeAsset: 'ETH' },
    ],
    passed: [passed('out', 'USDC', '50', 0, hash('b'), { with: '0xdoor', ...at(3) })],
    costs: [cost(hash('b'), '0.000028', 0, at(3))],
    arrivals: [
      { arrivalId: `1:${hash('b')}`, kind: 'deposit', asset: 'USDC', amount: '50', arrivedAt: new Date(at(3.1).at).toISOString() },
    ],
    left: [
      {
        nonce: '7',
        asset: 'USDC',
        amount: '100',
        destination: '0xsomebody',
        status: 'done',
        fee: { known: false },
        networkFee: { known: true, value: '3.004' },
        askedAt: asked,
      },
    ],
  });
  return rowsOf(moved, () => dec(ethereum));
}

// Catches: "−$0.16 in fees this week" in the search over $3.24 on the desk and in Activity, because withdrawals and the network weren't counted; and
// lines that come to a cent more or less than the sum above them.
test.each(['Home', 'desk', 'phone'])('on the %s the search counts every fee, the same sum as the last 7 days of the desk', (screen) => {
  const rows = week('3000'),
    { fees } = resultsBaseOf(NOW - 7 * DAY, rows, []);
  expect(fees).toBe('-3.252');
  plug.fees = () => cell(known(fees));
  const type = on(screen);
  act(() => {
    paid.set(known(feesIn({ rows, since: NOW - 7 * DAY })));
    events.set(known([]));
  });
  for (const text of ['fees this week', 'what did I pay in fees this week?', 'what did I pay in fees?']) {
    type(text);
    expect(says(), text).toMatch(/−\$3\.25 in fees (this week|in the last 7 days)/);
    // 0.16 + 3.00 + 0.08 are a cent less than the sum, and the largest has it
    expect(says(), text).toMatch(/Trading−\$0\.16Withdrawals−\$3\.01Network−\$0\.08Funding/);
  }
  type('funding this week');
  expect(says()).toMatch(/\$0\.00 in funding this week/);
  expect(says()).toMatch(/Withdrawals−\$3\.01/);
  type('fees 7d');
  expect(says()).toMatch(/−\$?3\.25/);
});

// Catches: a sum without the fee that nobody can put in dollars, told as all of them.
test.each(['Home', 'desk', 'phone'])('on the %s no sum is told while one fee isn’t known in dollars', (screen) => {
  const type = on(screen);
  act(() => {
    paid.set(known(feesIn({ rows: week(null), since: NOW - 7 * DAY })));
    events.set(known([]));
  });
  for (const text of ['fees this week', 'what did I pay in fees this week?', 'what did I pay in fees?', 'my funding this week']) {
    type(text);
    expect(says(), text).toContain('What you paid can’t be read right now');
    expect(says(), text).toMatch(/What ETH was worth on .+ isn’t known/);
    expect(says(), text).not.toMatch(/\$\d/);
  }
});

// Catches: one search keeping yesterday’s amount after a refresh, or another showing the older fallback total alongside it.
test.each(['Home', 'desk', 'phone'])('on %s a spoken-style fee question has one current answer or no amount', async (screen) => {
  const line = cell<import('../plug/lines.ts').Line | null>(known(null));
  const activity = cell<import('../plug/money.ts').Activity>();
  plug.lines = partial<NonNullable<Plug['lines']>>({ on: true, now: line });
  plug.money!.activity = () => ({ ...activity, older: async () => false });
  const type = on(screen);
  await act(async () => arrives());
  type('Um, what did fees cost me yesterday?');
  expect(says()).not.toMatch(/\$[0-9]/);
  const value = { sums: partial<import('../plug/money.ts').Sums>({ fees: '-4.25' }), gaps: [], lines: [], more: false };
  await act(async () => activity.set(known(value)));
  expect(says().match(/\$[0-9.]+/g)).toEqual(['$4.25']);
  type('How much were yesterday’s fees?');
  expect(says()).toContain('yesterday');
  expect(says().match(/\$[0-9.]+/g)).toEqual(['$4.25']);
  await act(async () => activity.set({ is: 'old', value, at: 1 }));
  expect(says()).not.toMatch(/\$[0-9]/);
  await act(async () =>
    line.set(
      known<import('../plug/lines.ts').Line>({
        id: 'leave:eth',
        moment: 'leave',
        words: 'ETH has no stop.',
        market: 'ETH-PERP',
        button: 'Add a stop',
        press: { open: 'stop', market: 'ETH-PERP' },
        stake: '1',
        until: null,
      }),
    ),
  );
  type('Am I safe?');
  expect(says()).toContain('ETH has no stop');
  type('Bin ich sicher?');
  expect(says()).not.toMatch(/\$[0-9]|^Ja/);
});

// Catches: an empty account depending on the overnight calculation, an unrounded loss, or Enter doing more than opening Home's stop.
test.each(['Home', 'desk', 'phone'])('on %s a safety answer prepares the same stop only on an explicit press', async (screen) => {
  const line = cell<import('../plug/lines.ts').Line | null>(known(null));
  const trades = cell<readonly import('../plug.ts').Position[]>(known([]));
  const draft = { do: 'protect', market: 'ETH-PERP', stop: '1430', target: 'keep' } as const;
  plug.positions = trades;
  // What a trade could cost at most stands in the account, so the answer waits for it.
  const account = cell<Account>();
  plug.account = account;
  plug.walkAway = cell(
    known(
      partial<import('../plug/waits.ts').Leaving>({
        walk: { is: 'cant tell', words: '', line: '3 programs may trade this account.', fix: null },
      }),
    ),
  );
  plug.lines = partial<NonNullable<Plug['lines']>>({ on: true, now: line });
  plug.money!.activity = () => ({
    ...cell(
      known(
        partial<import('../plug/money.ts').Activity>({
          sums: partial<import('../plug/money.ts').Sums>({ earned: '-1.032275728' }),
          gaps: [],
        }),
      ),
    ),
    older: async () => false,
  });
  const type = on(screen);
  type('am i safe?');
  expect(says()).toContain('Yes. Nothing is invested now, so price drops can’t lower your dollars.');
  type('Can I sleep?');
  expect(says()).toContain('3 programs may trade this account.');
  type('am i safe?');
  await act(async () => trades.set({ is: 'old', value: [], at: 0 }));
  expect(says()).not.toContain('Yes');
  type('how much did I lose today?');
  expect(says()).toContain('You lost $1.03 today, trading fees already included.');
  await act(async () => {
    trades.set(
      known([partial<import('../plug.ts').Position>({ market: 'ETH-PERP', guardsRead: 'known', stop: null, size: '1', side: 'long' })]),
    );
    line.set(
      known<import('../plug/lines.ts').Line>({
        id: 'no-stop',
        moment: 'leave',
        words: 'ETH has no stop. A bad night could cost you $20.',
        button: 'Add a stop',
        press: draft,
        market: draft.market,
        stake: '20',
        until: null,
      }),
    );
  });
  // With a trade open the account itself may be down by far more than what was closed today, so the answer says what it leaves out.
  type('how much did I lose today?');
  expect(says()).toContain('You lost $1.03 today, trading fees already included, open trades not counted.');
  type('Am I safe?');
  expect(says()).toContain('Reading your account…');
  await act(async () => account.set(known(partial<Account>({ equity: '10000' }))));
  type('am I safe?');
  expect(says()).toContain('No. ETH has no stop.');
  const buttons = Array.from(document.querySelectorAll('button')).filter((b) => b.textContent?.includes('Add a stop'));
  expect(buttons).toHaveLength(1);
  expect(opened).not.toHaveBeenCalled();
  const input = document.querySelector<HTMLInputElement>('[role=combobox], .inksearch input')!;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(opened).toHaveBeenCalledTimes(1);
  expect(opened.mock.calls[0]![0]).toMatchObject(
    screen === 'desk'
      ? { edit: { market: draft.market }, stop: draft.stop }
      : { k: 'exit', market: draft.market, what: 'stop', at: draft.stop },
  );
});

// Catches: treating a known shortfall as missing data, moving the whole target instead of the offer, or skipping review.
test.each(['Home', 'desk', 'phone'])('on %s the safe-money answer opens only the offered move for review', async (screen) => {
  const draft = { do: 'move', asset: 'USDC', amount: '375.27', from: 'trading', to: 'wallet' } as const;
  const line: import('../plug/lines.ts').Line = {
    id: 'safe-shortfall',
    moment: 'start',
    urgency: 'safe-money',
    stake: '8000',
    until: null,
    words: 'Your $8,000 safe money is still in trading. Move it out?',
    button: 'Move $375.27',
    press: draft,
  };
  plug.lines = partial<NonNullable<Plug['lines']>>({ on: true, now: cell(known(line)) });
  const review = vi.fn(async () =>
    partial<import('../plug/money.ts').MoneyReviewed>({
      draft,
      words: 'Move $375.27 to your wallet.',
      must: [],
      steps: [],
      until: Date.now() + 60_000,
    }),
  );
  const send = vi.fn();
  plug.money!.review = review;
  plug.money!.send = send;
  const type = on(screen);
  type('Am I safe?');
  expect(says()).toContain('No. Your $8,000 safe money is still in trading.');
  expect(says()).not.toContain('Move it out?');
  const buttons = Array.from(document.querySelectorAll('button')).filter((b) => b.textContent?.includes('Move $375.27'));
  expect(buttons).toHaveLength(1);
  expect(opened).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
  await act(async () => {
    buttons[0]!.click();
  });
  if (screen === 'desk') {
    expect(review).toHaveBeenCalledExactlyOnceWith(draft);
    expect(document.body.textContent).toContain('Move $375.27 to your wallet.');
  } else {
    expect(opened).toHaveBeenCalledExactlyOnceWith({ k: 'suremoney', draft }, ...(screen === 'phone' ? [99] : []));
  }
  expect(send).not.toHaveBeenCalled();
});

/** A long in Bitcoin of $4,000 that loses $400 when its price falls 10%, and a day that made $12.50. */
function withTrade(): void {
  const btc = partial<Market>({
      id: 'BTC-PERP',
      base: 'BTC',
      quote: 'USDC',
      name: 'Bitcoin',
      kind: 'perp',
      group: 'crypto',
      open: true,
      sizeStep: '0.00001',
      priceStep: () => '1',
    }),
    long = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      value: '4000',
      entry: '40000',
      mark: '40000',
      profit: '0',
      leverage: '1',
      marginMode: 'cross',
      liquidation: null,
      room: null,
      noLiquidation: true,
      stop: null,
      target: null,
      guardsRead: 'known',
    }),
    day = { from: '9987.5', to: '10000', deposits: '0', withdrawals: '0', trading: '12.5', coins: '0', funding: '0', fees: '0', by: [] },
    change = () => cell(known(partial<Change>(day))),
    positions = cell(known([long])),
    account = cell(known(partial<Account>({ equity: '10000', everything: '10000', free: '6000', withdrawable: '6000' })));
  plug = {
    ...plug,
    markets: cell(known([btc])),
    positions,
    account,
    money: { ...plug.money!, places: plug.holdings as never },
    quotes: cell(known({ 'BTC-PERP': partial<Quote>({ mark: '40000', change24h: null }) })),
    quote: () => cell(known(partial<Quote>({ mark: '40000', change24h: null }))),
    change,
    rest: answersFrom(
      partial<ToldReads>({
        who: plug.who,
        positions,
        account,
        day: change(),
        moves: plug.orders as never,
        past: plug.orders as never,
        paid,
        events,
        reach: NOW - 7 * DAY,
        now: () => NOW,
      }),
      () => whole,
    ),
    whatIf: (prices) => {
      const to = Number(prices['BTC-PERP'] ?? 40000),
        profit = String((to - 40000) / 10);
      return {
        equity: String(10000 + Number(profit)),
        change: profit,
        openProfit: profit,
        free: null,
        positions: [{ market: 'BTC-PERP', profit, ends: null, price: String(to) }],
      } as ReturnType<Plug['whatIf']>;
    },
  };
}
/** The desk fetches Home's answers when somebody asks for one. */
const homeAnswers = (): Promise<void> => act(async () => void (await import('./glass/stage-told.ts')));

// Catches: "what would a 10% drop cost me" answered with "What things cost here", and "what changed since yesterday" by nobody, on any of the three (#19829).
test.each(['Home', 'desk', 'phone'])('on the %s a move and the last day are answered however they are asked', async (screen) => {
  withTrade();
  const line = new Line(),
    type = on(screen, line),
    answer = (text: string): string => {
      type('');
      type(text);
      // Home and the phone show a move in the big line itself, and the search says nothing beside it
      const { moment } = line;
      return says() + (moment.is === 'if' ? ` ${moment.only?.id ?? 'everything'} ${moment.move}` : '');
    };
  act(arrives);
  const all = answer('what if everything falls 10%'),
    btc = answer('what if btc falls 10%'),
    up = answer('what if everything rises 10%');
  expect(all).toContain(screen === 'desk' ? '400' : 'everything -0.1');
  expect(new Set([all, btc, up]).size).toBe(3);
  for (const text of ['what would a 10% drop cost me', 'what do I lose if everything drops 10%', 'was kostet mich ein Fall um 10 %'])
    expect([text, answer(text)]).toEqual([text, all]);
  expect(answer('what would a 10% drop in BTC cost me')).toBe(btc);
  expect(answer('what does a 10% rise cost me')).toBe(up);
  for (const text of ['what changed today', 'what changed since yesterday', 'was hat sich seit gestern geändert']) {
    expect(answer(text), text).toContain('$12.50');
    expect(says(), text).toContain('in 24 hours');
  }
  // what is asked about fees keeps its answer
  answer('what does a trade cost');
  await homeAnswers();
  expect(says()).toContain('What things cost here');
  expect(answer('what did I pay in fees')).toContain('in fees');
});

// Catches: "what would a $1,000 trade cost me" understood by nobody, "what does a $1,000 BTC trade cost" answered with Bitcoin's price, and "I can't answer
// that yet" for good to whoever asked before the exchange had told its fees (#19836).
test.each(['Home', 'desk', 'phone'])(
  'on the %s what a trade costs is answered however it is asked, and comes by itself',
  async (screen) => {
    withTrade();
    const reading = partial<Preview>({
        fee: null,
        problems: [{ field: 'market', words: 'Reading the market.', weight: 'stops', reading: true }],
      }),
      rates = cell<number>(known(0));
    let fee: Preview = reading;
    plug = { ...plug, preview: () => fee, previewChanges: rates };
    const type = on(screen);
    type('what would a $1,000 trade cost me');
    await homeAnswers();
    expect(says()).toContain('Reading what things cost…');
    expect(says()).not.toMatch(/\$\d/);
    act(() => {
      fee = partial<Preview>({ fee: '0.45', problems: [] });
      rates.set(known(1));
    });
    for (const text of [
      'what would a $1,000 trade cost me',
      'what does a $1,000 BTC trade cost',
      'what does a trade cost',
      'was kostet mich ein Trade über 1.000 $',
    ]) {
      // the first one has been standing there since before
      if (text !== 'what would a $1,000 trade cost me') type(text);
      await homeAnswers();
      expect(says(), text).toMatch(/What things cost here.*?A trade of \$1,000, each way\$0\.45.*Buying a coin/s);
    }
    // an order stays an order
    type('buy $1,000 of BTC');
    expect(says()).not.toContain('What things cost here');
  },
);

// Catches: "Nobody can tell you that" for "how much would it cost me to trade", whose fees are known: a cost is no question about the future (#19961).
test.each(['Home', 'desk', 'phone'])('on the %s what it would cost to trade is answered with the fees', async (screen) => {
  withTrade();
  const type = on(screen);
  // the desk answers only what somebody asks about themselves
  for (const text of ['how much would it cost me to trade', ...(screen === 'desk' ? [] : ['what would it cost to trade'])]) {
    type(text);
    await homeAnswers();
    expect(says(), text).toContain('What things cost here');
  }
});

// Catches: "Your trade lost $0.53 this week" for "How much am I likely to earn this week?", and "$7.25 in fees" for what the fees might be: a time that is
// named says nothing about whether somebody asks for what was (#20017).
test.each(['Home', 'desk', 'phone'])('on the %s no guess, wish or plan is answered with what was made or paid', async (screen) => {
  withTrade();
  const none = cell(known([])),
    lost = partial<Trade>({ id: 'one', market: 'BTC-PERP', side: 'long', openedAt: monday - 3_600_000, closedAt: monday, result: '-0.53' });
  plug = {
    ...plug,
    rest: answersFrom(
      partial<ToldReads>({
        who: plug.who,
        positions: none,
        account: cell<Account>(),
        trades: cell(known([lost])),
        untold: none,
        day: cell<Change>(),
        moves: none,
        past: none,
        paid,
        events,
        reach: NOW - 7 * DAY,
        now: () => NOW,
      }),
      () => whole,
    ),
  };
  const type = on(screen);
  act(arrives);
  await homeAnswers();
  for (const text of [
    'How much am I likely to earn this week?',
    'How much could I potentially earn this week?',
    'How much might I realistically make this week?',
    'Can I end up profitable this week?',
    'How much could I, realistically, make this week?',
    'How much do I stand to make this week?',
    'What is my expected profit this week?',
    'What’s my profit goal this week?',
    'What do I earn this week if I trade more?',
    'Can my account grow this week?',
    'What should I buy this week?',
    'How much might I realistically pay in fees this week?',
    'What are my likely fees this week?',
    'How much am I likely to make on BTC this week?',
  ]) {
    type(text);
    await homeAnswers();
    expect(says(), text).not.toMatch(/0\.53|7\.25|12\.50|Your trade|You (?:made|lost|paid)|in fees/);
    expect(says(), text).not.toBe('');
  }
  type('How much am I likely to earn this week?');
  await homeAnswers();
  expect(says()).toContain('Nobody can tell you that');
  // what can be lost is known from the open trades, with "realistically" in it too, and a trade's fees are quoted as before
  for (const [text, answer] of [
    ['How much might I realistically lose this week?', 'no stop loss'],
    ['How much can I lose?', 'no stop loss'],
    ['How much can my BTC lose?', 'no stop loss'],
    ['What could my BTC trade lose this week?', 'no stop loss'],
    ['How much would a trade cost me?', 'What things cost here'],
  ] as const) {
    type(text);
    await homeAnswers();
    expect(says(), text).toContain(answer);
  }
  for (const text of ['How much did I pay in fees this week?', 'Can I see what I paid in fees this week?']) {
    type(text);
    expect(says(), text).toContain('in fees');
    expect(says(), text).toMatch(/7\.25|12\.50/);
  }
  // Home and the phone tell a week from the change of everything, the desk from what was booked, or, as here where nobody adds that up, the trades that ended
  for (const text of [
    'What did I earn this week?',
    'Could you tell me what I made this week?',
    'Will you tell me how much I made this week?',
  ]) {
    type(text);
    await homeAnswers();
    expect(says(), text).toMatch(/0\.53|12\.50/);
  }
});

// Catches: "what would a $5,000 trade cost me" answered with what $1,000 costs, or one size named beside another one's fee (#19855).
test.each(['Home', 'desk', 'phone'])('on the %s a trade costs what the preview says for the size that was typed', async (screen) => {
  withTrade();
  const fees: Record<string, string> = { '1000': '0.45', '5000': '2.31', '250.5': '0.12' },
    buys: Record<string, string> = { '1000': '0.7', '5000': '3.61', '250.5': '0.18' },
    of = (all: Record<string, string>, amount: string): string | null => all[String(Number(amount))] ?? null;
  plug = {
    ...plug,
    preview: (draft) => partial<Preview>({ fee: draft.do === 'open' ? of(fees, draft.size.amount) : null, problems: [] }),
    daily: { ...plug.daily!, swap: (ask) => partial<ReturnType<MarketsPart['swap']>>({ fee: 'give' in ask ? of(buys, ask.give) : null }) },
  };
  const type = on(screen);
  for (const [text, sum, fee, buy] of [
    ['what would a $5,000 trade cost me', '$5,000', '$2.31', '$3.61'],
    ['what would a $5k trade cost me', '$5,000', '$2.31', '$3.61'],
    ['was kostet mich ein Trade über 5.000 USD', '$5,000', '$2.31', '$3.61'],
    ['what would a $250.50 trade cost me', '$250.50', '$0.12', '$0.18'],
    ['what does a trade cost', '$1,000', '$0.45', '$0.70'],
    // the preview has no fee for this one, and the next can't be read
    ['what would a $3 trade cost me', '$1,000', '$0.45', '$0.70'],
    ['what would a $1.2.3 trade cost me', '$1,000', '$0.45', '$0.70'],
  ] as const) {
    type('');
    type(text);
    await homeAnswers();
    expect(says(), text).toContain(`A trade of ${sum}, each way${fee}`);
    expect(says(), text).toContain(`Buying a coin for ${sum}${buy}`);
  }
});

// Catches: "$1,543.10" in the answer for what Home's card calls "$1,543.1", a cent that this market's prices don't have (#19928).
test.each(['Home', 'desk', 'phone'])('on the %s the answer about a stop writes its price like the card on Home', (screen) => {
  plug = { ...plug, lines: partial<NonNullable<Plug['lines']>>({ on: true, now: cell(known(null)) }) };
  for (const [side, price, mark, en, de] of [
    ['buy', '1543.1', '1550', 'Your stop loss bought back at $1,543.1.', 'Dein Stop-Loss hat bei 1.543,1 USD zurückgekauft.'],
    ['sell', '1546.9', '1540', 'Your stop loss sold at $1,546.9.', 'Dein Stop-Loss hat bei 1.546,9 USD verkauft.'],
  ] as const) {
    const from = {
      fills: () => ({
        value: [
          {
            ...fill('ETH-PERP', side, '2', price, 0, null, '1'),
            filledAt: new Date(Date.now() - 3_600_000).toISOString(),
            positionBefore: side === 'buy' ? '-2' : '2',
            origin: 'stop' as const,
          },
        ],
        at: 1,
      }),
      quote: () => cell(known(partial<Quote>({ mark }))),
      markets: cell(known([partial<Market>({ id: 'ETH-PERP', base: 'ETH', priceStep: () => '0.1' })])),
    };
    const card = createSoldLine(from).read();
    const words = card.is === 'known' ? card.value!.words : '';
    expect(words).toContain(en);
    plug = { ...plug, stopSold: createStopSold(from) };
    const type = on(screen);
    type('');
    type('what did my stop save me?');
    expect(says()).toContain(words);
    type('was hat mir mein Stop gespart');
    expect(says()).toContain(de);
  }
});
