// @vitest-environment happy-dom
/** A sheet over a room has Escape to itself, with every other key handler of the desktop product mounted. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import { Payday } from '../rooms/payday/index.tsx';
import '../rooms/payday/history.tsx';
import Glass from './index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The room is only the button that opens the sheet, and the glass isn't painted. What listens to the keys is the app's own.
vi.mock('./money.tsx', () => ({ MoneyRoom: () => <Payday on={({ children }) => <div>{children}</div>} /> }));
vi.mock('./pool.tsx', () => ({
  Pool: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useLens: () => null,
}));
// The window of charts draws on a canvas. It hears no key.
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {}, now() {} };
    open() {}
    close() {}
  },
}));

const partial = <T,>(some: Partial<T>): T => some as T;
const plug = partial<Plug>({
  mode: 'test',
  who: still({ is: 'known', value: { as: 'person', name: 'Ada', blocked: null }, at: 0 }),
  quotes: NOT_YET,
  holdings: NOT_YET,
  markets: NOT_YET,
  positions: NOT_YET,
  account: NOT_YET,
  orders: NOT_YET,
  fills: NOT_YET,
  holds: NOT_YET,
  person: {} as Plug['person'],
  readPayHistory: vi.fn(),
});

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  history.replaceState(null, '', '/money');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const sheet = () => document.querySelector<HTMLDialogElement>('dialog.pd-sheet[open]');
const opener = () => host.querySelector<HTMLButtonElement>('button.pd-start')!;
const opens = async (): Promise<void> => {
  opener().focus();
  await act(async () => opener().click());
  await vi.waitFor(() => expect(sheet()).not.toBeNull());
};
/** As a browser does it: a dialog hears of Escape only where nobody has taken the key. */
const escapes = async (from: Element): Promise<KeyboardEvent> => {
  const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  await act(async () => {
    from.dispatchEvent(key);
    const over = sheet();
    if (!key.defaultPrevented && over && over.dispatchEvent(new Event('cancel', { cancelable: true }))) over.close();
  });
  return key;
};

// Catches: the page under the sheet took Escape, so Pay yourself stayed open (#21540).
it('closes Pay yourself with Escape, the first time and again, from any place in it', async () => {
  await act(async () => root.render(<Glass plug={plug} at={{ room: 'money' }} />));
  await opens();
  await escapes(sheet()!.querySelector('.x')!);
  expect(sheet()).toBeNull();

  await opens();
  await act(async () => sheet()!.querySelector<HTMLElement>('.x')!.click());
  expect(sheet()).toBeNull();

  await opens();
  await escapes(document.body);
  expect(sheet()).toBeNull();
  expect(location.pathname).toBe('/money');

  // With nothing over it the page has the key again.
  expect((await escapes(document.body)).defaultPrevented).toBe(true);
});

// Catches: the sheet was closed after it had left the page, and the keyboard stood nowhere.
it('is closed while it still stands on the page, so that the browser gives the keyboard back', async () => {
  await act(async () => root.render(<Glass plug={plug} at={{ room: 'money' }} />));
  await opens();
  const over = sheet()!,
    close = over.close.bind(over),
    stood: boolean[] = [];
  over.close = () => {
    stood.push(over.isConnected);
    close();
  };
  await escapes(over);
  expect(stood[0]).toBe(true);
});
