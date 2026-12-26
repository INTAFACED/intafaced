// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { askAgain } from '../../../base/recorded';
import type { Event, Fill, Known, Live, Market, Plug, Position, Quote, Range, Who } from '../../../plug';
import type { Before } from '../../../plug/copy';
import type { Money, Results } from '../../../plug/money';
import type { ReplayHeld, ReplayPosition } from '../../../plug/replay';
import { Engine, Shell } from '../core';
import { Head } from '../look';
import { TheirsContext, type Theirs } from '../recorded/theirs';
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
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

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
  const shown = async (address: string | null, from = '2026-12-03') => {
    const before: Before = { from: Date.parse(`${from}T00:00:00.000Z`), closed, fills: address ? [fill] : null };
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
  expect(tabs()).toEqual(['Closed trades']);
  expect(document.querySelector('.historyNav small')?.textContent).toBe(
    'After fees, before funding · since 3 Dec · no entry or exit, they would tell whose account this is',
  );
  // Catches: "since 21 Dec" over trades of 20 Dec, where the account trades so much that the list begins today.
  await shown(null, '2026-12-21');
  expect(document.querySelector('.historyNav small')?.textContent).toContain('After fees, before funding · the latest 2 · no entry');
  // Catches: such a row pressed for the trade that was, and the market of today opened as if it were that trade.
  expect(document.querySelectorAll('tbody button')).toHaveLength(0);

  await shown(`0x${'c0'.repeat(20)}`);
  expect(document.querySelector('.historyNav small')?.textContent).toBe('After fees, before funding · since 3 Dec');
  expect(tabs()).toEqual(['Closed trades', 'Fills']);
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

// Catches: 1.42 BTC in the ten minutes, 0.87 on the desk, and a History that only says "No trade closed" (three of the first who came, 27 Dec 2026).
test('an empty History of a looked-at account says what became of the trades of its ten minutes', async () => {
  const at = Date.parse('2026-12-26T03:48:00.000Z'),
    then = (symbol: string, side: 'long' | 'short', size: string) => ({ of: partial<ReplayPosition>({ symbol, side, size }), made: null }),
    holds = (market: string, side: 'long' | 'short', size: string) => partial<Position>({ market, side, size }),
    held = partial<ReplayHeld>({
      startMs: at,
      each: [
        then('BTC-PERP', 'long', '1.41892'),
        then('SUI-PERP', 'short', '6126.4'),
        then('ETH-PERP', 'long', '5'),
        then('ADA-PERP', 'short', '10'),
      ],
    });
  const rows = async (now: readonly Position[]) => {
    const plug = partial<Plug>({
      mode: 'watching',
      who: IN,
      positions: known(now),
      borrowed: { address: null, at, asked: partial({}), before: known<Before>({ from: at, closed: [], fills: null }) },
    });
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ go: () => undefined } as never}>
            <TheirsContext.Provider value={partial<Theirs>({ held })}>
              <Activity />
            </TheirsContext.Provider>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    return [...document.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
  };
  const same = [holds('SUI-PERP', 'short', '6126.4'), holds('ETH-PERP', 'long', '5'), holds('ADA-PERP', 'short', '10')];
  expect(await rows([holds('BTC-PERP', 'long', '0.86714'), same[0]!, holds('ETH-PERP', 'short', '2')])).toEqual([
    ['BTC', 'long', '1.41892', '0.86714', '−38.89%'],
    ['SUI', 'short', '6,126.4', '6,126.4', 'Unchanged'],
    ['ETH', 'long', '5', '2 short', 'Turned'],
    ['ADA', 'short', '10', 'None', '−100.00%'],
  ]);
  // Nothing changed: then there is nothing to tell.
  expect(await rows([holds('BTC-PERP', 'long', '1.41892'), ...same])).toEqual([]);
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
  expect([...document.querySelectorAll('tbody tr')].map((row) => [...row.children].map((one) => one.textContent))).toEqual([
    ['BTC', '48,641', '50,273', '$2.18B', '$2.47B'],
    ['ETH', '1,546.0', '1,604.0', '$2.18B', '$2.47B'],
  ]);
});
