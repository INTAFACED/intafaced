// @vitest-environment happy-dom
/** The way from the desk to taking money out: two lines in the menu of the trading account. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NOT_YET } from '../../base/known';
import type { Known, Live, Plug } from '../../plug';
import Desktop from './index';

// What stands around the menu: its boxes, its lines and its notices.
vi.mock('./boxes/Boxes', () => ({ Bench: ({ children }: { children: unknown }) => children, Bolder: () => null, Desk: () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));
vi.mock('./after', async (all) => ({ ...(await all<object>()), Pulse: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** The part of it that the desk reads here, each field checked. */
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
let root: Root;
const leave = vi.fn();
beforeEach(() => {
  leave.mockClear();
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));
async function openMenu(mode: Plug['mode'], away?: typeof leave) {
  const plug = partial<Plug>({
    mode,
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    account: NOT_YET,
    positions: live([]),
    orders: live([]),
    markets: live([]),
    holds: live([]),
    watchlist: { ...live<readonly string[]>([]), set: () => {} },
    fills: live([]),
    events: live([]),
    quote: () => NOT_YET,
    quotes: NOT_YET,
  });
  await act(async () => root.render(<Desktop plug={plug} version={1} {...(away ? { leave: away } : {})} />));
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Trading account"]')!.click());
}
const line = (words: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((one) => one.textContent === words);

test.each([
  ['Withdraw', { room: 'money', part: 'withdraw' }],
  ['Send', { room: 'money', part: 'send' }],
  ['Money and activity', { room: 'money' }],
] as const)('%s in the menu of the trading account leads there', async (words, to) => {
  await openMenu('test', leave);
  // Only in the menu, never on the desk itself.
  expect(document.querySelector('.workArea')!.textContent).not.toContain(words);
  await act(async () => line(words)!.click());
  expect(leave.mock.calls).toEqual([[to]]);
});

// Catches: a way to take money out of somebody else's account, or one that leads nowhere.
test.each([
  ['an account that is only looked at', 'watching', leave],
  ['a desk that stands alone', 'test', undefined],
] as const)('%s offers neither', async (_, mode, away) => {
  await openMenu(mode, away);
  expect(document.querySelector('dialog')!.textContent).toContain('What can hurt me?');
  expect([line('Withdraw'), line('Send')]).toEqual([undefined, undefined]);
});
