// @vitest-environment happy-dom
/** Somebody halfway through an amount does something else from Search and types on. The desk, its keys, Search and the ticket are the real ones. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Account, Fill, Known, Market, Order, Plug, Position, Preview, Quote, Who } from '../../plug.ts';
import { useShell } from './core.tsx';

const bench = vi.hoisted(() => ({
  desk: { desks: { all: [] }, desk: { boxes: {}, tree: null }, setUp: { id: 'one' }, undo: 'BTC 3 charts', redo: null },
  store: { undo: vi.fn(), add: vi.fn(() => 'watchlist2') },
  hand: { go: vi.fn(), slots: new Map() },
}));
vi.mock('./ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
vi.mock('./parts/Levels', () => ({ AtLevels: () => null }));
vi.mock('./parts/PriceCurve', () => ({ Profile: () => null }));
vi.mock('./parts/DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./parts/Snapshot', () => ({ LastWeek: () => null, Snapshot: () => null }));
vi.mock('./parts/PriceStudy', () => ({ StopHistory: () => null }));
vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
vi.mock('./boxes/Boxes', async () => {
  const { ticket: Ticket } = await import('./parts/Views');
  const box = { show: () => {}, w: 300, h: 700, chosen: {}, choose: () => {} };
  return {
    Bench: ({ children }: { children: ReactNode }) => <>{children}</>,
    Bolder: () => null,
    parts: [{ kind: 'watchlist', name: 'Watchlist' }],
    useBench: () => bench,
    useDesk: () => bench.desk,
    Desk: () => (
      <>
        <Ticket id="ticket" market={useShell().market} {...box} />
        <button type="button" data-add onClick={(e) => e.currentTarget.nextElementSibling!.querySelector('button')!.focus()} />
        <div data-panel tabIndex={-1}>
          <button type="button" />
        </div>
      </>
    ),
  };
});
vi.mock('./boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null, useCharts: () => () => {} }));
vi.mock('./boxes/words', () => ({ useBeside: () => null, useDeskWords: () => () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./after', () => ({ Pulse: () => null, AfterLine: () => null }));
vi.mock('./Moved', () => ({ LeftToday: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));
vi.mock('../../base/command/use-suggestion.ts', () => ({ useSuggestion: () => null }));

import Desktop from './index.tsx';
// The desk asks for it when it is needed. Here only the way back is on trial, and not how fast this machine reads files.
import './Commands.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', at: Date.now(), value }),
  quote = known(partial<Quote>({ mark: '60000', last: '60000', bid: '59999', ask: '60001' })),
  sent = vi.fn(),
  reviews = vi.fn(async () => new Promise<never>(() => {}));
const plug = partial<Plug>({
  mode: 'test',
  who: cell<Who>(known(partial<Who>({ as: 'person', name: 'TEST', blocked: null }))),
  markets: cell<readonly Market[]>(
    known(
      ['BTC', 'ETH'].map((base) =>
        partial<Market>({
          id: `${base}-PERP`,
          base,
          name: base,
          kind: 'perp',
          open: true,
          closed: null,
          group: 'crypto',
          quote: 'USDC',
          maxLeverage: 40,
          minValue: '10',
          priceStep: () => '1',
          sizeStep: '0.0001',
        }),
      ),
    ),
  ),
  quotes: cell<Readonly<Record<string, Quote>>>(known({})),
  account: cell<Account>(known(partial<Account>({ equity: '10000', free: '9000', marginUsed: '0' }))),
  positions: cell<readonly Position[]>(known([])),
  orders: cell<readonly Order[]>(known([])),
  dangers: cell(known([])),
  holds: cell(known([])),
  fills: cell<readonly Fill[]>(known([])),
  holdings: cell(known([])),
  events: cell(known([])) as never,
  watchlist: { ...cell<readonly string[]>(known([])), set: () => {} },
  quote: () => cell<Quote>(quote),
  book: () => cell(),
  trades: cell(known([])),
  candles: () => ({ ...cell(known([])), older: async () => false }),
  say: () => ({ draft: null, parts: [], problems: [], next: [] }),
  whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }) as never,
  preview: () =>
    partial<Preview>({
      problems: [],
      effect: 'opens',
      size: '1',
      value: '100',
      margin: '10',
      price: '100',
      slippage: null,
      worst: '100',
      fee: '0.1',
      liquidation: { before: null, after: null },
      before: { equity: '10000', free: '9000', marginUsed: '0' },
      after: { equity: '10000', free: '8900', marginUsed: '100' },
    }),
  review: reviews as never,
  send: sent,
});

let root: Root;
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  HTMLElement.prototype.scrollIntoView ??= () => {};
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Desktop plug={plug} version={1} at={{ room: 'desk', market: 'BTC-PERP' }} />));
  await vi.waitFor(() => act(async () => expect(size()).toBeTruthy()), { timeout: 8000 });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  expect(sent).not.toHaveBeenCalled();
});

const size = () => document.querySelector<HTMLInputElement>('.ticket [data-label="Size"] input')!,
  side = () => document.querySelector('.ticket .side [aria-pressed=true]')!.textContent,
  line = () => document.querySelector<HTMLInputElement>('dialog[open] input[role=combobox]'),
  rows = () => [...document.querySelectorAll<HTMLElement>('dialog[open] [role=option]')],
  write = (el: HTMLInputElement, value: string, caret: number) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.setSelectionRange(caret, caret);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
/** One key as a browser gives it: to whatever has the keyboard, into its field at the cursor, and Enter in a field to its form, when nobody took it. */
const press = async (key: string, more: KeyboardEventInit = {}) => {
  const at = document.activeElement ?? document.body,
    code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key,
    event = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...more });
  await act(async () => void at.dispatchEvent(event));
  if (event.defaultPrevented || more.ctrlKey || !(at instanceof HTMLInputElement)) return;
  if (key === 'Enter') await act(async () => at.form?.requestSubmit());
  if (key.length !== 1) return;
  const from = at.selectionStart!;
  await act(async () => write(at, at.value.slice(0, from) + key + at.value.slice(at.selectionEnd!), from + 1));
};
/** 37 stands in Size, with the cursor or the marked part where the case wants it. */
const begin = async (from = 2, to = from, way: 'none' | 'backward' = 'none') => {
  const el = size();
  await act(async () => (el.focus(), write(el, '37', 2)));
  el.setSelectionRange(from, to, way);
  return el;
};
const search = async (words: string, first: string) => {
  await press('k', { ctrlKey: true });
  await vi.waitFor(() => act(async () => expect(document.querySelector('dialog[open] .cmdPanel [role=listbox]')).toBeTruthy()), {
    timeout: 8000,
  });
  await act(async () => (line()!.focus(), write(line()!, words, words.length)));
  expect(rows()[0]?.textContent).toContain(first);
};
/** Enter, and long enough after it for a menu or a panel to get the keyboard and for anybody to take it back from them. */
const choose = async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  await press('Enter');
  await act(async () => void vi.advanceTimersByTime(500));
};
const undo = () => search('undo layout change', 'Undo layout change');

describe('an action that stays on the desk', () => {
  // Catches: 37, an action from Search, then "5" setting 4,500 because the keyboard was left on the page and 5 is the key for half.
  it.each(['Enter', 'mouse'])('by %s, and the next digit goes on with the same amount', async (way) => {
    const el = await begin();
    await undo();
    if (way === 'mouse') await act(async () => rows()[0]!.click());
    else await press('Enter');
    expect(bench.store.undo).toHaveBeenCalledOnce();
    expect(line()).toBeNull();
    expect(document.activeElement === el).toBe(true);
    await press('5');
    expect(size().value).toBe('375');
  });

  // Catches: the cursor at the end after the way back, or a marked digit that is no longer marked.
  it.each([
    [0, 0, '537'],
    [1, 1, '357'],
    [0, 1, '57'],
    [0, 2, '5'],
  ])('puts back what was marked from %i to %i', async (from, to, after) => {
    const el = await begin(from, to, from === to ? 'none' : 'backward');
    await undo();
    // A browser may forget it while Search lies over the desk.
    el.setSelectionRange(2, 2);
    await press('Enter');
    expect([el.selectionStart, el.selectionEnd]).toEqual([from, to]);
    if (from !== to) expect(el.selectionDirection).toBe('backward');
    await press('5');
    expect(size().value).toBe(after);
  });

  // Catches: a letter or digit that is also a key of the desk choosing the other side, half the money or a review.
  it('leaves every key of the desk without effect on the order', async () => {
    await begin();
    await undo();
    await press('Enter');
    const before = side();
    for (const key of 'sbfmeSHRF') await press(key, { shiftKey: key < 'a' });
    // They stand where somebody typed them, seen at once, and did nothing else.
    expect([size().value, side(), document.querySelector('dialog[open]')]).toEqual(['37sbfmeSHRF', before, null]);
  });

  // Catches: words that an action says being wiped as the keyboard comes back to the order.
  it('keeps what the action says', async () => {
    const el = await begin();
    await search('link panels', 'Link panels');
    await press('Enter');
    expect(document.querySelector('.notice')?.textContent).toContain('same group number');
    expect(document.activeElement === el).toBe(true);
  });

  // Catches: Enter held a little long in Search opening the review of the order it came back to.
  it('takes no held Enter for the order, and the next Enter as ever', async () => {
    await begin();
    await undo();
    await press('Enter');
    for (let i = 0; i < 3; i++) await press('Enter', { repeat: true });
    expect(document.querySelector('.workArea[data-shut], dialog[open]')).toBeNull();
    await press('Enter');
    expect(document.querySelector('.workArea[data-shut]')).toBeTruthy();
  });

  // Catches: a press beside Search leaving the keyboard on the page, where the next digit is a trading key.
  it('comes back too when Search is only put away', async () => {
    const el = await begin(1);
    await undo();
    await act(async () => document.querySelector<HTMLElement>('dialog[open] [aria-label="Close search"]')!.click());
    expect(line()).toBeNull();
    expect(document.activeElement === el).toBe(true);
    await press('5');
    expect(size().value).toBe('357');
    expect(bench.store.undo).not.toHaveBeenCalled();
  });

  // Catches: a later Search, asked for from somewhere else, putting the cursor into an order that was left long ago.
  it('goes back once, and not again after somebody has left the order', async () => {
    const el = await begin();
    await undo();
    await press('Enter');
    expect(document.activeElement === el).toBe(true);
    await act(async () => el.blur());
    await undo();
    await press('Enter');
    expect(document.activeElement === el).toBe(false);
  });
});

describe('a place somebody chose', () => {
  const panel = () => document.querySelector<HTMLElement>('[data-panel]')!,
    guide = () => document.querySelector<HTMLElement>('dialog[open]:not(.ink)')!,
    opensGuide = async () => {
      await search('shortcuts', 'Shortcuts');
      await press('Enter');
      await vi.waitFor(() => act(async () => expect(guide()).toBeTruthy()), { timeout: 8000 });
    };

  // Catches: the order keeping the keyboard after its owner asked for a menu, which opens a moment after Search has gone.
  it('a menu has the keyboard', async () => {
    await begin();
    await search('add a panel', 'Add a panel');
    await choose();
    expect(document.activeElement === panel().querySelector('button')).toBe(true);
    await press('5');
    expect(size().value).not.toBe('375');
  });

  // Catches: the order taking the keyboard back from a new panel, which gets it one frame later.
  it('a new panel has the keyboard', async () => {
    bench.hand.go.mockImplementation(() => requestAnimationFrame(() => panel().focus()));
    await begin();
    await search('add watchlist', 'Add Watchlist');
    await choose();
    expect(document.activeElement === panel()).toBe(true);
  });

  // Catches: the cursor in the order behind a window that was just opened, or the next digit after a look at it setting half the money.
  it.each([false, true])('a window has the keyboard until it is put away, also with Search asked for from it (%s)', async (again) => {
    const el = await begin(1);
    await opensGuide();
    expect(document.querySelector('.workArea[data-shut]')).toBeTruthy();
    expect(document.activeElement === el).toBe(false);
    if (again) {
      await undo();
      await press('Enter');
    } else await act(async () => void guide().dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(document.querySelector('.workArea[data-shut]')).toBeNull();
    expect(document.activeElement === el).toBe(true);
    await press('5');
    expect(size().value).toBe('357');
  });

  // Catches: a cursor that waits for an order long after its owner went on to another market from that window.
  it('a market chosen on the way ends the way back', async () => {
    await begin();
    await opensGuide();
    await search('eth', 'ETH');
    await choose();
    expect(document.querySelector<HTMLElement>('.ticket')!.dataset.market).toBe('ETH-PERP');
    expect(document.activeElement?.closest('.ticket') ?? null).toBeNull();
  });

  // Catches: the rest of a BTC amount typed into the order of another market.
  it('another market gets no cursor from the order before it', async () => {
    await begin();
    await search('eth', 'ETH');
    await choose();
    expect(document.querySelector<HTMLElement>('.ticket')!.dataset.market).toBe('ETH-PERP');
    expect(document.activeElement?.closest('.ticket') ?? null).toBeNull();
  });
});

// Catches: the keyboard left on the page after the list of shortcuts was put away, so that the next Tab begins at the top of the desk (#23728).
it('Shortcuts opened by its key gives the keyboard back to the button that had it', async () => {
  const from = document.querySelector<HTMLElement>('[data-add]')!,
    guide = () => document.querySelector<HTMLElement>('dialog[open]');
  from.focus();
  // happy-dom draws no focus ring, and a button pressed by hand has none.
  const matches = from.matches.bind(from);
  from.matches = (what: string) => what === ':focus-visible' || matches(what);
  await press('/', { ctrlKey: true });
  await vi.waitFor(() => act(async () => expect(guide()).toBeTruthy()), { timeout: 8000 });
  expect(document.activeElement === from).toBe(false);
  await act(async () => void guide()!.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(guide()).toBeNull();
  expect(document.activeElement === from).toBe(true);
});
