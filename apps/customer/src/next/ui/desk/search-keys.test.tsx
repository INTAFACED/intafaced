// @vitest-environment happy-dom
/** Between Ctrl K and the open search no letter may reach the desk's own keys, however late its files are. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DeskEntry, listenForSearch } from '../../base/desk-entry.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Draft, Fill, Known, Market, Order, Plug, Position, Quote, Reviewed, Who } from '../../plug.ts';
import { useDeskEvents, useShell } from './core.tsx';

/** The search's own files, which come when a case says so. */
const files = vi.hoisted(() => {
  let come = () => {};
  const here = new Promise<void>((ok) => (come = ok));
  return { here, come: () => come(), opened: [] as string[], pasted: [] as boolean[] };
});
vi.mock('./Commands', async () => {
  await files.here;
  const { useLayoutEffect, useRef } = await import('react');
  const { Window } = await import('./card.tsx');
  return {
    Commands: ({ initial, pasted, dismiss }: { initial: string; pasted: { current: boolean }; dismiss?: unknown }) => {
      files.opened.push(initial);
      files.pasted.push(pasted.current);
      const input = useRef<HTMLInputElement>(null);
      useLayoutEffect(() => input.current?.focus(), []);
      const field = <input ref={input} role="combobox" defaultValue={initial} />;
      return dismiss ? (
        field
      ) : (
        <Window title="Search" kind="ink" close={() => {}}>
          {field}
        </Window>
      );
    },
  };
});
const side = vi.fn();
vi.mock('./boxes/Boxes', () => ({
  Bench: ({ children }: { children: ReactNode }) => <>{children}</>,
  Bolder: () => null,
  useBench: () => ({ store: { read: () => ({ desk: { boxes: {} } }), show: () => {}, add: () => {} } }),
  useDesk: () => ({ desk: { boxes: {} } }),
  Desk: () => {
    const { review } = useShell(),
      { instruction } = useDeskEvents();
    side(instruction?.action ?? null);
    return <button type="button" data-review onClick={() => review(close)} />;
  },
}));
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./after', () => ({ Pulse: () => null }));
vi.mock('./Moved', () => ({ LeftToday: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));
vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));

import Desktop from './index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(fields: Partial<T>) => fields as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: Date.now(), value });
const btc = partial<Market>({
  id: 'BTC-PERP',
  base: 'BTC',
  name: 'BTC',
  kind: 'perp',
  open: true,
  group: 'crypto',
  quote: 'USDC',
  priceStep: () => '1',
  sizeStep: '0.0001',
});
const held = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '0.001', entry: '50000', openedAt: 1, guards: [] });
const close: Draft = { do: 'close', kind: 'market', market: 'BTC-PERP', share: '1' };
const send = vi.fn(),
  reviews = vi.fn(async (draft: Draft) => {
    const free = { equity: '1000', free: '900', marginUsed: '100' };
    return partial<Reviewed>({
      id: 'TEST',
      draft,
      words: 'TEST',
      until: Date.now() + 30_000,
      preview: {
        size: '0.001',
        effect: 'closes',
        problems: [],
        price: '50000',
        worst: '45000',
        fee: '0.03',
        liquidation: { before: null, after: null },
        before: free,
        after: free,
      } as never,
    });
  });
const plug = partial<Plug>({
  mode: 'test',
  who: cell<Who>(known(partial<Who>({ as: 'person', name: 'Test' }))),
  markets: cell<readonly Market[]>(known([btc])),
  quotes: cell<Readonly<Record<string, Quote>>>(known({})),
  account: cell<Account>(),
  positions: cell<readonly Position[]>(known([held])),
  orders: cell<readonly Order[]>(known([])),
  holds: cell(known([])),
  fills: cell<readonly Fill[]>(known([])),
  holdings: cell(known([])),
  watchlist: { ...cell<readonly string[]>(known([])), set: () => {} },
  quote: () => cell<Quote>(),
  book: () => cell(),
  trades: cell(known([])),
  preview: () => ({ problems: [] }) as never,
  whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }) as never,
  review: reviews as never,
  send,
});

let root: Root;
const show = (entry: ReturnType<typeof listenForSearch> | null = null, under = false) =>
  act(async () =>
    root.render(
      <DeskEntry.Provider value={entry}>
        <Desktop plug={plug} version={1} at={{ room: 'desk', market: 'BTC-PERP' }} under={under} />
      </DeskEntry.Provider>,
    ),
  );
const field = () => document.querySelector<HTMLInputElement>('dialog[open] input[role=combobox]');
/** One key as a browser gives it: to whatever has the focus, and into its field when nobody took it. */
const press = (key: string, more: KeyboardEventInit = {}) => {
  const at = document.activeElement ?? document.body,
    event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
  at.dispatchEvent(event);
  if (!event.defaultPrevented && key.length === 1 && !more.ctrlKey && at instanceof HTMLInputElement) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(at, at.value + key);
    at.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return event;
};
/** Without waiting between the keys: React draws only what it draws at once. */
const type = (words: string) => act(async () => void [...words].forEach((c) => press(c)));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  files.opened.length = 0;
  files.pasted.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
/** No key of the desk acted: no side was chosen, nothing was reviewed or sent. */
const quiet = () => {
  expect(side.mock.calls.every(([action]) => action === null)).toBe(true);
  expect(reviews).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
};

// Catches: "s" typed right after Ctrl K choosing Sell while the search's files are on their way (seen on the beta on 26 Dec 2026).
test('letters typed right after Ctrl K stand in the search, also before its files are here', async () => {
  await show();
  await act(async () => void press('s'));
  expect(side).toHaveBeenLastCalledWith('Sell at market');
  side.mockClear();
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await show();
  await act(async () => void press('k', { ctrlKey: true }));
  await type('sol stop f');
  expect(field()?.value).toBe('sol stop f');
  expect(press('k', { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
  quiet();
});

// Catches: a press on Confirm by the first space, or a key of the desk, on the way from an open review to the search.
test('from an open review Ctrl K and what is typed at once send nothing', async () => {
  // Its first moment asleep passes on the test's own clock.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  await show();
  await act(async () => document.querySelector<HTMLButtonElement>('[data-review]')!.click());
  // Its Confirm is awake, so the first space would press it.
  const confirm = () => document.querySelector<HTMLButtonElement>('dialog.review button.primary:not(:disabled)');
  await vi.waitFor(
    async () => {
      await act(async () => void vi.advanceTimersByTime(100));
      expect(confirm()).toBeTruthy();
    },
    { timeout: 10_000, interval: 1 },
  );
  expect(confirm()?.textContent).toContain('Confirm');
  reviews.mockClear();
  await act(async () => void press('k', { ctrlKey: true }));
  await type('am i safe s');
  expect(field()?.value).toBe('am i safe s');
  expect(document.querySelector('dialog.review')).toBeNull();
  quiet();
}, 20_000);

// Catches: Ctrl K before the desk stood being lost, and the letters after it landing on the desk.
test('what was asked before the desk stood waits for its search', async () => {
  const entry = listenForSearch();
  expect(press('k', { ctrlKey: true }).defaultPrevented).toBe(true);
  for (const c of 'losx') press(c);
  press('Backspace');
  await show(entry);
  expect(field()?.value).toBe('los');
  await type('ses');
  expect(field()?.value).toBe('losses');
  quiet();
});

// Catches: select all between the landing button and the opening field, then replacing appends instead.
test('the first field keeps a selection made before the desk stands', async () => {
  const entry = listenForSearch('$100');
  press('a', { ctrlKey: true });
  await show(entry);
  const el = field()!;
  expect([el.value, el.selectionStart, el.selectionEnd]).toEqual(['$100', 0, 4]);
  quiet();
});

// Catches: Shift+Left after the field appears shrinking a selection started with Shift+Left before it appeared.
test('the moving end stays on the left through the first field', async () => {
  const entry = listenForSearch('$100');
  press('ArrowLeft', { shiftKey: true });
  await show(entry);
  const el = field()!;
  expect([el.selectionStart, el.selectionEnd, el.selectionDirection]).toEqual([3, 4, 'backward']);
  quiet();
});

// Catches: "$100.05" that becomes ".05$100" in Safari, which forgets where somebody writes when the window opens after that was said.
test.each([
  ['at the end', '', [4, 4]],
  ['with two of it marked', 'ArrowLeft', [2, 4]],
])('they go on writing where they were when the window opens, %s', async (_where, key, at) => {
  const opens = vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
    // The native dialog should go straight to the field, even before the explicit Safari fallback.
    expect(this.querySelector('[autofocus]')).toBe(this.querySelector('input[role=combobox]'));
    this.setAttribute('open', '');
    this.querySelector<HTMLInputElement>('input[role=combobox]')?.setSelectionRange(0, 0);
  });
  const entry = listenForSearch('$100');
  if (key) for (let i = 0; i < 2; i += 1) press(key, { shiftKey: true });
  await show(entry);
  const el = field()!;
  expect(opens).toHaveBeenCalled();
  expect([el.value, el.selectionStart, el.selectionEnd]).toEqual(['$100', ...at]);
  opens.mockRestore();
  quiet();
});

// Catches: a search that opens behind the way around, which has its own line for what was typed.
test('leaves what was typed to the way around while that stands over it, and takes it if that is gone', async () => {
  const entry = listenForSearch();
  press('k', { ctrlKey: true });
  for (const c of '$100') press(c);
  await show(entry, true);
  expect(field()).toBeNull();
  press('0');
  await show(entry);
  expect(field()?.value).toBe('$1000');
  quiet();
});

// Catches: a second native dialog taking focus and laying out the desk again when Search loads.
test('the same window keeps the typed text and focus while Search loads', async () => {
  await show();
  await act(async () => void press('k', { ctrlKey: true }));
  await type('sol');
  // Some of it came out of a chat, and is read as one idea there too.
  await act(async () => void field()!.dispatchEvent(new Event('paste', { bubbles: true })));
  const waiting = field()!.closest('dialog');
  files.come();
  await vi.waitFor(() => act(async () => expect(files.opened).toContain('sol')));
  expect(files.pasted).not.toContain(false);
  expect(field()!.closest('dialog')).toBe(waiting);
  expect(document.activeElement).toBe(field());
  expect(document.querySelector('.workArea')?.hasAttribute('data-shut')).toBe(true);
  await type(' s');
  expect(field()?.value).toBe('sol s');
  quiet();
});
