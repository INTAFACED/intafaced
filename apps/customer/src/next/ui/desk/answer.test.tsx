// @vitest-environment happy-dom
/** The desk's search, asked what was paid. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Event, Known, Live, Market, Plug, Quote, Who } from '../../plug';
import type { Asset, MarketsPart } from '../../plug/markets';
import type { Paid, Rest, Told } from '../../plug/rest';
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
const eth = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', name: 'Ethereum', kind: 'perp', group: 'crypto', open: true });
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
  orders: live([]),
  dangers: live([]),
  holdings: live([]),
  watchlist: { ...live([]), set: () => undefined },
  quotes: live({}),
  account: live(partial<Account>({})),
  quote: () => live(partial<Quote>({})),
  book: () => live({ bids: [], asks: [] }),
  daily: partial<MarketsPart>({
    assets: live([asset]),
    asset: () => live(asset),
    find: () => [],
    alerts: { ...live([]), ways: live([]) } as never,
    lists: live([]) as never,
    inbox: live([]) as never,
  }),
  say: () => ({ draft: null, parts: [], problems: [], next: [] }),
});
const shell = { market: 'ETH-PERP', connected: true, popup: () => {}, go: () => {}, review: () => {}, tell: () => {} } as never;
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
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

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
    expect(says(), text).toBe('No matches · Clear search');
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
