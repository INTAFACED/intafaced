// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { askAgain } from '../../../base/recorded';
import type { Event, Fill, Known, Live, Market, Past, Plug, Quote, Range, Trade, Who } from '../../../plug';
import type { Before } from '../../../plug/copy';
import type { Money, Results } from '../../../plug/money';
import { Engine, Shell } from '../core';
import { Head } from '../look';
import { HoldingCost } from '../after/Holding';
import { Activity, FeesSummary, FundingSummary } from './History';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Live<T> => {
  const state: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => state, watch: () => () => {} };
};
/** Somebody is signed in: a visitor has no weeks of fees behind them, and is shown none. */
const IN = known<Who>({ as: 'person', name: 'TEST', blocked: null });

let root: Root;
/** Everything here is from 2026, and a date from another year is written with its year. */
beforeEach(() => {
  vi.setSystemTime(Date.UTC(2026, 11, 31, 12));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

// Catches: Desk Activity showing gross e.amount instead of net e.effect on closing perp fills, where fees turn a small gross gain into a net loss; types, lint, and existing tests miss it because both amount and effect are Dec | null.
test('Desk Activity shows net effect when present and falls back to amount otherwise', async () => {
  const events: readonly Event[] = [
    {
      id: 'close-flipped-by-fee',
      at: 4_000,
      what: 'trade',
      words: 'ETH-PERP sold',
      market: 'ETH-PERP',
      amount: '0.05',
      effect: '-0.04',
      state: 'done',
    },
    {
      id: 'close-net-gain',
      at: 3_000,
      what: 'trade',
      words: 'BTC-PERP sold',
      market: 'BTC-PERP',
      amount: '0.36',
      effect: '0.293',
      state: 'done',
    },
    {
      id: 'close-breakeven-minus-fee',
      at: 2_000,
      what: 'trade',
      words: 'SOL-PERP sold',
      market: 'SOL-PERP',
      amount: '0',
      effect: '-0.09',
      state: 'done',
    },
    {
      id: 'deposit-no-effect',
      at: 1_000,
      what: 'deposit',
      words: 'USDC deposited',
      market: null,
      amount: '100.125',
      state: 'done',
    },
    {
      id: 'entry-null-amount',
      at: 500,
      what: 'trade',
      words: 'BTC-PERP bought',
      market: 'BTC-PERP',
      amount: null,
      state: 'done',
    },
    {
      id: 'entry-fee',
      at: 400,
      what: 'trade',
      words: 'BTC-PERP bought',
      market: 'BTC-PERP',
      amount: null,
      effect: '-0.01005',
      state: 'done',
    },
    {
      id: 'small-entry-fee',
      at: 300,
      what: 'trade',
      words: 'BTC-PERP bought',
      market: 'BTC-PERP',
      amount: null,
      effect: '-0.0045',
      state: 'done',
    },
  ];
  const loading: Live<readonly Fill[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
  const plug = partial<Plug>({
    who: IN,
    mode: 'test',
    fills: loading,
    events: known(events),
  });
  const shell = { go: () => {}, popup: () => {} } as never;

  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );

  const activityTab = [...document.querySelectorAll<HTMLButtonElement>('.historyNav button')].find((b) => b.textContent === 'Activity')!;
  await act(async () => activityTab.click());

  const rows = [...document.querySelectorAll('tbody tr')].map((tr) => {
    const cell = tr.querySelectorAll('td')[1]!;
    return [tr.querySelectorAll('td')[0]!.textContent, cell.textContent, cell.className];
  });

  expect(rows).toEqual([
    ['ETH-PERP sold', '−$0.04', 'neg'],
    ['BTC-PERP sold', '+$0.29', 'pos'],
    ['SOL-PERP sold', '−$0.09', 'neg'],
    ['USDC deposited', '+$100.125', 'pos'],
    ['BTC-PERP bought', 'Unknown', ''],
    ['BTC-PERP bought', '−$0.01', 'neg'],
    ['BTC-PERP bought', '−$0.0045', ''],
  ]);
});

const feedOf = <T,>(state: Known<T>): Live<T> => ({ read: () => state, watch: () => () => {} });
const resultsOf = (over: Partial<Results>): Results =>
  partial<Results>({
    since: 0,
    total: '0',
    closed: '0',
    openNow: '0',
    openBefore: '0',
    coins: '0',
    funding: '0',
    fees: '0',
    rows: [],
    won: 0,
    lost: 0,
    left: [],
    ...over,
  });

function moneyPlug(byRange: Partial<Record<Range, Known<Results>>>, mode: Plug['mode'] = 'test'): Plug {
  const byLive: Partial<Record<Range, Live<Results>>> = {
    '1W': feedOf(byRange['1W'] ?? { is: 'unknown', why: '' }),
    '1M': feedOf(byRange['1M'] ?? { is: 'unknown', why: '' }),
  };
  return partial<Plug>({
    who: IN,
    mode,
    money: partial<Money>({
      results: (range: Range) => byLive[range] ?? feedOf({ is: 'unknown', why: '' }),
    }),
  });
}

// Catches: History tab-header 7d/30d fees reversing sign, rounding sub-cent fees to $0.00, or failing on rebates/zero.
test('FeesSummary renders known 7d and 30d fees in the History header, preserving sub-cent and rebate values', async () => {
  const cases: { week: string; month: string; expected: string }[] = [
    { week: '-1.24', month: '-5.4', expected: 'Fees 7d $1.24 · 30d $5.40' },
    { week: '-0.0025', month: '-1234.56', expected: 'Fees 7d $0.0025 · 30d $1,234.56' },
    { week: '0.45', month: '0', expected: 'Fees 7d −$0.45 · 30d $0.00' },
  ];

  for (const { week, month, expected } of cases) {
    const plug = moneyPlug({
      '1W': { is: 'known', value: resultsOf({ fees: week }), at: 1_000 },
      '1M': { is: 'known', value: resultsOf({ fees: month }), at: 1_000 },
    });
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Head name="History">
            <i className="grow" />
            <FeesSummary />
          </Head>
        </Engine.Provider>,
      ),
    );
    const summary = document.querySelector<HTMLElement>('.head > small.muted');
    expect(summary?.textContent).toBe(expected);
    expect(summary?.getAttribute('title')).toBeNull();
  }
});

// Catches: Funding tab-header 7d/30d totals dropping signs, mis-signing zero, or hiding sub-cent funding as $0.00.
test('FundingSummary renders known signed 7d and 30d funding in the Funding header', async () => {
  const cases: { week: string; month: string; expected: string }[] = [
    { week: '-0.42', month: '1.15', expected: 'Funding 7d −$0.42 · 30d +$1.15' },
    { week: '0', month: '-0.0025', expected: 'Funding 7d $0.00 · 30d −$0.0025' },
    { week: '0.0025', month: '0', expected: 'Funding 7d +$0.0025 · 30d $0.00' },
  ];

  for (const { week, month, expected } of cases) {
    const plug = moneyPlug({
      '1W': { is: 'known', value: resultsOf({ funding: week }), at: 1_000 },
      '1M': { is: 'known', value: resultsOf({ funding: month }), at: 1_000 },
    });
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Head name="Funding">
            <i className="grow" />
            <FundingSummary />
          </Head>
        </Engine.Provider>,
      ),
    );
    const summary = document.querySelector<HTMLElement>('.head > small.muted');
    expect(summary?.textContent).toBe(expected);
    expect(summary?.getAttribute('title')).toBeNull();
  }
});

// Catches: Unknown results, missing plug.money, or null figures rendering as $0.00 instead of Unknown.
test('FeesSummary and FundingSummary render Unknown (never $0.00) when results are unknown, missing, or null', async () => {
  const why = 'Your trades at the exchange couldn’t be read.';
  const unknownPlug = moneyPlug({
    '1W': { is: 'unknown', why },
    '1M': { is: 'unknown', why },
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={unknownPlug}>
        <Head name="History">
          <i className="grow" />
          <FeesSummary />
        </Head>
        <Head name="Funding">
          <i className="grow" />
          <FundingSummary />
        </Head>
      </Engine.Provider>,
    ),
  );
  const unknownSummaries = [...document.querySelectorAll<HTMLElement>('.head > small.muted')];
  expect(unknownSummaries.map((el) => el.textContent)).toEqual(['Fees 7d Unknown · 30d Unknown', 'Funding 7d Unknown · 30d Unknown']);
  expect(unknownSummaries.map((el) => el.getAttribute('title'))).toEqual([why, why]);

  const noMoneyPlug = partial<Plug>({ mode: 'test', who: IN });
  await act(async () =>
    root.render(
      <Engine.Provider value={noMoneyPlug}>
        <Head name="History">
          <i className="grow" />
          <FeesSummary />
        </Head>
        <Head name="Funding">
          <i className="grow" />
          <FundingSummary />
        </Head>
      </Engine.Provider>,
    ),
  );
  const missingSummaries = [...document.querySelectorAll<HTMLElement>('.head > small.muted')];
  expect(missingSummaries.map((el) => el.textContent)).toEqual(['Fees 7d Unknown · 30d Unknown', 'Funding 7d Unknown · 30d Unknown']);

  const nullValuePlug = moneyPlug({
    '1W': { is: 'known', value: partial<Results>({ fees: null as never, funding: undefined as never }), at: 1_000 },
    '1M': { is: 'known', value: partial<Results>({ fees: undefined as never, funding: null as never }), at: 1_000 },
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={nullValuePlug}>
        <Head name="History">
          <i className="grow" />
          <FeesSummary />
        </Head>
        <Head name="Funding">
          <i className="grow" />
          <FundingSummary />
        </Head>
      </Engine.Provider>,
    ),
  );
  expect([...document.querySelectorAll<HTMLElement>('.head > small.muted')].map((el) => el.textContent)).toEqual([
    'Fees 7d Unknown · 30d Unknown',
    'Funding 7d Unknown · 30d Unknown',
  ]);
});

// Catches: Loading results rendering as $0.00 instead of an ellipsis, and stale reads hiding their staleness.
test('FeesSummary and FundingSummary render ellipsis while loading and mark stale reads honestly', async () => {
  const loadingPlug = moneyPlug({
    '1W': { is: 'loading' },
    '1M': { is: 'loading' },
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={loadingPlug}>
        <Head name="History">
          <i className="grow" />
          <FeesSummary />
        </Head>
        <Head name="Funding">
          <i className="grow" />
          <FundingSummary />
        </Head>
      </Engine.Provider>,
    ),
  );
  expect([...document.querySelectorAll<HTMLElement>('.head > small.muted')].map((el) => el.textContent)).toEqual([
    'Fees 7d … · 30d …',
    'Funding 7d … · 30d …',
  ]);

  const oldPlug = moneyPlug({
    '1W': { is: 'old', value: resultsOf({ fees: '-2.5', funding: '-0.12' }), at: 1_000 },
    '1M': { is: 'known', value: resultsOf({ fees: '-8.0', funding: '0.75' }), at: 2_000 },
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={oldPlug}>
        <Head name="History">
          <i className="grow" />
          <FeesSummary />
        </Head>
        <Head name="Funding">
          <i className="grow" />
          <FundingSummary />
        </Head>
      </Engine.Provider>,
    ),
  );
  const oldSummaries = [...document.querySelectorAll<HTMLElement>('.head > small.muted')];
  expect(oldSummaries.map((el) => el.textContent)).toEqual(['Fees 7d $2.50 · 30d $8.00', 'Funding 7d −$0.12 · 30d +$0.75']);
  expect(oldSummaries.map((el) => el.getAttribute('title'))).toEqual(['Last read', 'Last read']);
});

// Catches: Watching mode leaking private money totals or querying private money.results.
test('FeesSummary and FundingSummary omit private totals in watching mode', async () => {
  const resultsSpy = vi.fn(() => feedOf({ is: 'known', value: resultsOf({ fees: '-1.00', funding: '1.00' }), at: 1_000 }));
  const watchingPlug = partial<Plug>({
    who: IN,
    mode: 'watching',
    money: partial<Money>({ results: resultsSpy }),
  });

  await act(async () =>
    root.render(
      <Engine.Provider value={watchingPlug}>
        <Head name="History">
          <i className="grow" />
          <FeesSummary />
        </Head>
        <Head name="Funding">
          <i className="grow" />
          <FundingSummary />
        </Head>
      </Engine.Provider>,
    ),
  );

  expect(document.querySelectorAll('.head > small.muted')).toHaveLength(0);
  expect(resultsSpy).not.toHaveBeenCalled();
});

// Catches: "Fees 7d Unknown · 30d Unknown" over the empty history of a desk nobody is signed in to (the beta, 26 Dec 2026).
test('a visitor is shown no fees and no funding of theirs', async () => {
  sessionStorage.setItem('intafaced:switch:ten-minutes', '1');
  askAgain();
  const visitor = partial<Plug>({ mode: 'test', who: known<Who>({ as: 'visitor' } as Who) });
  await act(async () =>
    root.render(
      <Engine.Provider value={visitor}>
        <FeesSummary />
        <FundingSummary />
      </Engine.Provider>,
    ),
  );
  expect(document.body.textContent).toBe('');
  sessionStorage.clear();
  askAgain();
});

// Catches: a lent account's day told in the zone of whoever looks (the day before, in America), an hour beside it, or a list of its fills.
test('History of a lent account has closed trades with their day, and of a pasted one its fills too', async () => {
  const at = Date.parse('2026-12-20T00:00:00.000Z');
  const closed: Before['closed'] = [
    { id: '2', market: 'BTC-PERP', side: 'long', result: '11.75', at },
    { id: '1', market: 'ETH-PERP', side: 'short', result: '-0.004', at: at - 86_400_000 },
  ];
  const fill = partial<Fill>({ id: 'f', market: 'HYPE-USDC', side: 'sell', size: '2', price: '60', fee: '0.05', profit: null, at });
  const shown = async (address: string | null) => {
    const before: Before = { from: Date.parse('2026-12-03T00:00:00.000Z'), closed, fills: address ? [fill] : null };
    const plug = partial<Plug>({
      mode: 'watching',
      who: IN,
      fills: address ? known([fill]) : feedOf({ is: 'unknown', why: '' }),
      borrowed: { address, at, asked: partial({}), before: known(before) },
    });
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ go: () => undefined } as never}>
            <Activity />
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    return [...document.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
  };
  const tabs = () => [...document.querySelectorAll('.historyNav button')].map((button) => button.textContent);

  expect(await shown(null)).toEqual([
    ['BTC', 'long', '+$11.75', '20 Dec'],
    ['ETH', 'short', '−$0.004', '19 Dec'],
  ]);
  expect(tabs()).toEqual(['Closed trades', 'Results']);
  expect(document.querySelector('.historyNav small')?.textContent).toBe('After fees, before funding · since 3 Dec');

  await shown(`0x${'c0'.repeat(20)}`);
  expect(tabs()).toEqual(['Closed trades', 'Results', 'Fills']);
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.historyNav button')].at(-1)!.click());
  // what a coin brought when it was sold isn't told: it is not an entry
  expect([...document.querySelectorAll('tbody td')].map((cell) => cell.textContent).slice(0, 6)).toEqual([
    'HYPE',
    '▼ Sell',
    '2',
    '60.000',
    '$0.05',
    'Unknown',
  ]);
});

// Catches: a coin sale in a person's own History read 'Entry', the word of the purchases (27 Dec 2026).
test('your own coin sale is never called an entry, and a fill that opened a trade still is', async () => {
  const fill = (id: string, market: string, side: Fill['side'], profit: Fill['profit']): Fill => ({
    id,
    market,
    side,
    size: '1.44',
    price: '68.85',
    fee: '0.05',
    profit,
    at: 0,
  });
  const plug = partial<Plug>({
    who: IN,
    fills: known([
      fill('sold', 'HYPE-USDC', 'sell', null),
      fill('sold-told', 'HYPE-USDC', 'sell', '3.20'),
      fill('bought', 'HYPE-USDC', 'buy', null),
      fill('short', 'BTC-PERP', 'sell', null),
      fill('closed', 'BTC-PERP', 'buy', '-2.50'),
    ]),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  expect([...document.querySelectorAll('tbody tr')].map((row) => row.querySelectorAll('td')[5]?.textContent)).toEqual([
    'Unknown',
    '+$3.20',
    'Entry',
    'Entry',
    '−$2.50',
  ]);
});

// Catches: on a wide screen, and beside a recorded trade, Open orders and an empty History stood next to each other with the same price ranges in both.
test('an empty History is one quiet line and repeats no other box', async () => {
  vi.doMock('../FirstTrade', () => ({ FirstSteps: () => <table /> }));
  const plug = partial<Plug>({ who: IN, fills: known([]), events: known([]) });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  await act(async () => void (await import('../FirstTrade')));
  expect(document.querySelector('.historyTable')?.textContent).toBe('No fills yet');
  expect(document.querySelector('table')).toBeNull();
  vi.doUnmock('../FirstTrade');
});

// Catches: on the ultrawide desk a visitor's History and the Funding beside it showed the same three rows (27 Dec 2026).
test('a visitor’s History tells the day of the markets and not their funding again', async () => {
  const quote = (told: Partial<Quote>) =>
      known(
        partial<Quote>({
          volume24h: '2180000000',
          openInterest: '2470000000',
          funding: { rate: '0.0001', everyHours: 1, next: 0 },
          ...told,
        }),
      ),
    btc = quote({ low24h: '48641', high24h: '50273' }),
    // The exchange tells low and high only for the market that is open: the other one's come from its hours.
    eth = quote({ low24h: null, high24h: null }),
    hours = Array.from({ length: 25 }, (_, i) => ({ t: i, o: 1575, h: i === 0 ? 9999 : 1580 + i, l: 1570 - i, c: 1575, v: 1 })),
    plug = partial<Plug>({
      who: known<Who>({ as: 'visitor' } as Who),
      fills: { read: () => ({ is: 'loading' }), watch: () => () => {} },
      watchlist: Object.assign(known<readonly string[]>(['BTC-PERP', 'ETH-PERP']), { set: vi.fn() }),
      markets: known([partial<Market>({ id: 'ETH-PERP', base: 'ETH', kind: 'perp', open: true, priceStep: () => '0.1' })]),
      quotes: known({}),
      quote: (id) => (id === 'BTC-PERP' ? btc : eth),
      lately: known({ 'ETH-PERP': hours }),
    });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  expect(document.body.textContent).not.toMatch(/Fills|Closed trades|Activity/);
  expect([...document.querySelectorAll('tbody tr')].map((row) => [...row.children].map((one) => one.textContent))).toEqual([
    ['BTC', '48,641', '50,273', '$2.18B', '$2.47B'],
    ['ETH', '1,546.0', '1,604.0', '$2.18B', '$2.47B'],
  ]);
});

test('distinguishes a market order without a limit from a missing price, and keeps the trigger', async () => {
  const entry = (id: string, kind: Past['order']['kind'], extra: Partial<Past['order']> = {}): Past => ({
    order: {
      id,
      kind,
      market: 'BTC-PERP',
      side: 'sell',
      size: '1',
      filled: '1',
      price: null,
      trigger: null,
      at: 1,
      closesOnly: true,
      ...extra,
    },
    at: 2,
    ended: 'filled',
    words: 'Filled',
  });
  const plug = partial<Plug>({
    who: IN,
    past: known([
      entry('market', 'market'),
      entry('forced', 'market', { liquidation: 'venue' }),
      entry('missing', 'limit'),
      entry('stop', 'stop', { trigger: '120' }),
    ]),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity orders />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  expect(
    [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')].map((row) => [row.cells[2]?.textContent, row.cells[3]?.textContent]),
  ).toEqual([
    ['Market', 'Market'],
    ['Liquidation', 'Market'],
    ['Limit', 'Unknown'],
    ['Stop loss', '120.00'],
  ]);
});

test('shows plain cancellation reasons in History Orders without repeating the status label, and exposes order refs', async () => {
  const row = (id: string, ended: Past['ended'], words: string, venueId?: string): Past => ({
    order: {
      id,
      ...(venueId ? { venueId } : {}),
      kind: 'stop',
      market: 'SOL-PERP',
      side: 'sell',
      size: '2',
      filled: '0',
      price: null,
      trigger: '135',
      at: 1,
      closesOnly: true,
    },
    at: 2,
    ended,
    words,
  });
  const plug = partial<Plug>({
    who: IN,
    past: known([
      { ...row('0x1111', 'cancelled', 'entry_ended', 'v-1-2'), why: 'its entry ended before it filled' },
      row('0x2222', 'cancelled', 'its trade was closed', 'v-1-4'),
      row('0x3333', 'cancelled', ''),
      row('0x4444', 'filled', 'Filled'),
    ]),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity orders />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const rows = [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  expect(rows.map((r) => r.cells[6]?.textContent)).toEqual([
    'cancelled · its entry ended before it filled',
    'cancelled · its trade was closed',
    'cancelled',
    'filled',
  ]);
  expect(rows.map((r) => r.dataset.orderRef)).toEqual(['v-1-2', 'v-1-4', '0x3333', '0x4444']);
});

// Catches: the list beside the results held only the trades of the last week, so a win rate of a month could not be looked up trade by trade.
test('a figure in Results opens exactly the trades it is made of, also those older than the seven-day list', async () => {
  localStorage.clear();
  const now = Date.now(),
    DAY = 86_400_000,
    ended = (id: string, side: Trade['side'], result: string, daysAgo: number): Trade =>
      partial<Trade>({
        id,
        market: 'BTC-PERP',
        side,
        size: '0.1',
        entry: '60000',
        exit: '60100',
        result,
        ended: 'by hand',
        openedAt: now - daysAgo * DAY - 7_200_000,
        closedAt: now - daysAgo * DAY,
      }),
    week = [ended('a', 'long', '10', 1)],
    every = [...week, ended('b', 'short', '-4', 12), ended('c', 'long', '2.5', 20), ended('d', 'long', '99', 80)],
    plug = partial<Plug>({
      who: IN,
      fills: known([]),
      events: known([]),
      trades: known(week),
      money: partial<Money>({ trades: known(every) }),
    });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const press = (find: (b: HTMLButtonElement) => boolean) =>
    act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(find)!.click());
  await press((b) => b.textContent === 'Closed trades');
  const results = () => [...document.querySelectorAll('tbody tr')].map((row) => row.querySelectorAll('td')[5]?.textContent);
  expect(results()).toEqual(['+$10.00', '−$4.00', '+$2.50']);
  expect(document.querySelector('.resultsPick small')?.textContent).toBe('3 trades +$8.50');

  await press((b) => b.textContent === 'Results');
  const by = document.querySelector<HTMLSelectElement>('[aria-label="Compare by"]')!;
  await act(async () => {
    by.value = 'Side';
    by.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await press((b) => b.getAttribute('aria-label') === 'Long: show 2 trades');
  expect(results()).toEqual(['+$10.00', '+$2.50']);
  expect(document.querySelector('.resultsPick small')?.textContent).toBe('2 trades +$12.50');
});

// Catches: a line that takes a cent from its neighbour to come to the sum above, and then differs from the very trades it opens.
test('a line in Results is exactly what its own trades came to', async () => {
  localStorage.clear();
  const now = Date.now(),
    ended = (id: string, market: string, result: string): Trade =>
      partial<Trade>({ id, market, side: 'long', result, ended: 'by hand', openedAt: now - 60_000, closedAt: now - 1_000 }),
    trades = known([
      ended('a', 'BTC-PERP', '14.763'),
      ended('b', 'BTC-PERP', '9.371'),
      ended('c', 'ETH-PERP', '9.543'),
      ended('d', 'SOL-PERP', '-9.118'),
    ]),
    plug = partial<Plug>({ who: IN, fills: known([]), events: known([]), trades, money: partial<Money>({ trades }) });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ go: () => undefined } as never}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Results')!.click());
  expect(document.querySelector('.resultsSums')?.textContent).toContain('+$24.56');
  expect([...document.querySelectorAll('tbody tr')].map((row) => row.lastElementChild?.textContent).sort()).toEqual([
    '+$24.13',
    '+$9.54',
    '−$9.12',
  ]);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="BTC: show 2 trades"]')!.click());
  expect(document.querySelector('.resultsPick small')?.textContent).toBe('2 trades +$24.13');
});

// Catches: "No funding payments yet" on the desk, and no word at a position, while the exchange has taken an hour and not told its amount (#21903).
test('an hour of funding that waits for its amount stands on the desk, and its amount takes its place', async () => {
  const at = Date.UTC(2026, 11, 31, 11);
  const waits = { id: `funding-pending:${at}`, at, what: 'funding', words: 'Funding for 11:00', market: null, amount: null, pending: true };
  const paid: Event = { id: 'p1', at, what: 'funding', words: 'BTC-PERP funding', market: 'BTC-PERP', amount: '-1.25', state: 'done' };
  const reading: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
  const show = async (events: readonly Event[], activity: Live<unknown>) => {
    const plug = partial<Plug>({
      who: IN,
      events: known(events),
      markets: known<readonly Market[]>([]),
      watchlist: known([]) as never,
      quotes: known({}),
      money: partial<Money>({ activity: (() => activity) as never }),
    });
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ go: () => {} } as never}>
            <Activity funding />
            <aside>
              <HoldingCost r={{ market: 'BTC-PERP' } as never} />
            </aside>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    return [
      [...document.querySelectorAll('.historyTable tbody tr')].map((row) => row.textContent),
      document.querySelector('aside')!.textContent,
      document.body.textContent!.includes('No funding payments yet'),
    ];
  };
  const told = (lines: readonly object[], sums: object) => known({ lines, sums, gaps: [], more: false });
  const row = expect.stringMatching(/^Funding for 11:00amount pending/);
  const before: Event = { ...paid, id: 'p0', at: at - 3_600_000, amount: '-2' };
  expect(await show([], told([waits], { pending: 1, funding: '0' }))).toEqual([[row], 'Funding, past 7 days amount pending', false]);
  expect(await show([before], told([waits], { pending: 1, funding: '-2' }))).toEqual([
    [row, expect.stringContaining('−$2.00')],
    'Funding, past 7 days−$2.00 amount pending',
    false,
  ]);
  expect(await show([paid], told([paid], { funding: '-1.25' }))).toEqual([
    [expect.stringContaining('−$1.25')],
    'Funding, past 7 days−$1.25',
    false,
  ]);
  expect((await show([], reading))[2]).toBe(false);
  expect((await show([], told([], { funding: '0' })))[2]).toBe(true);
});
