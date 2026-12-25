// @vitest-environment happy-dom
/** "Fees this week", typed on Home, on the desk and on the phone: the three real searches over one account. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell, type Cell } from '../live/cell.ts';
import { answersFrom } from '../live/rest/index.ts';
import type { Paid } from '../live/rest/fees.ts';
import type { ToldReads } from '../live/rest/told.ts';
import type { Account, Change, Event, Fill, Known, Market, Plug, Preview, Quote, Who } from '../plug.ts';
import type { Asset, MarketsPart } from '../plug/markets.ts';
import type { Money, Results } from '../plug/money.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Commands, useDeskReader } from './desk/Commands.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Palette, useCommand } from './glass/palette.tsx';
import { Dock } from './phone/dock.tsx';

vi.mock('./phone/lens.tsx', () => ({ Lens: () => null }));
vi.mock('./desk/ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
const DESK = vi.hoisted(() => ({ desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null }));
vi.mock('./desk/boxes/Boxes', () => ({ parts: [], useBench: () => ({ store: {}, hand: {} }), useDesk: () => DESK }));
vi.mock('./desk/boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

let paid: Cell<readonly Paid[]>, fills: Cell<readonly Fill[]>, events: Cell<readonly Event[]>, plug: Plug;
let box: HTMLDivElement, root: Root;
/** The exchange answers: 7.25 of fees and 1.50 of funding since Monday, and more of both the Thursday before. */
const arrives = (): void => {
  const funding = (at: number, amount: string) => partial<Event>({ what: 'funding', at, amount });
  paid.set(
    known([
      { at: monday, fee: '7.25' },
      { at: thursday, fee: '100' },
    ]),
  );
  events.set(known([funding(monday, '-1.5'), funding(thursday, '-20')]));
  fills.set(known([]));
};
beforeEach(() => {
  [paid, fills, events] = [cell<readonly Paid[]>(), cell<readonly Fill[]>(), cell<readonly Event[]>()];
  const none = cell(known([])),
    who = cell<Who>(known({ as: 'person', name: null, blocked: null }));
  plug = partial<Plug>({
    mode: 'test',
    who,
    rest: answersFrom(partial<ToldReads>({ who, positions: none, paid, events, reach: NOW - 7 * DAY, now: () => NOW })),
    fills,
    events,
    markets: cell(
      known([partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', name: 'Ethereum', kind: 'perp', group: 'crypto', open: true })]),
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

function Home(): JSX.Element {
  const cmd = useCommand({ plug, go: () => {}, room: () => {}, here: () => null });
  return <Palette plug={plug} go={() => {}} cmd={cmd} home reviewing={false} />;
}
const DeskSearch = (): JSX.Element => <Commands initial="" {...useDeskReader()} />;
const shell = { market: 'ETH-PERP', connected: true, popup: () => {}, go: () => {}, review: () => {}, tell: () => {} } as never;
const SCREENS: Readonly<Record<string, () => JSX.Element>> = {
  Home: () => <Home />,
  phone: () => (
    <Dock plug={plug} open={() => {}} under={false} covered={false} here={null} room="home" visit={() => {}} box={{ current: box }} />
  ),
  desk: () => (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell}>
        <DeskSearch />
      </Shell.Provider>
    </Engine.Provider>
  ),
};
function on(screen: string): (text: string) => void {
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({}) })}>
        {SCREENS[screen]!()}
      </HouseIs.Provider>,
    ),
  );
  const field = document.querySelector<HTMLInputElement>('[role=combobox], .inksearch input')!;
  return (text) =>
    act(() => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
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
