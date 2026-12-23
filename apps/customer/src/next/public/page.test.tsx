// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Night, Shown } from '../night';

/** Each account that was opened, by its address, with the night that runs on it. */
const nights = vi.hoisted(() => new Map<string, FakeNight>());
interface FakeNight extends Night {
  show(next: Partial<Shown>): void;
  closed: boolean;
}
vi.mock('./live', () => ({ follow: (_: unknown, address: string) => ({ address, close: () => {} }) }));
vi.mock('../night', () => ({
  openNight({ address }: { address: string }) {
    const night = fakeNight();
    nights.set(address, night);
    return night;
  },
}));

import type { Exchange } from './exchange';
import { FUNDS } from './funds';
import { Page } from './page';
import { showWatch } from '../night/ring';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.UTC(2026, 11, 22, 15, 20);
const ONE = `0x${'ab12'.repeat(10)}`;
const OTHER = `0x${'cd34'.repeat(10)}`;
const KEY = '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318';
const QUIET = showWatch(null, NOW);
const WATCHING = { ...QUIET, on: true, since: NOW };

function fakeNight(): FakeNight {
  const ears = new Set<() => void>();
  let shown: Shown = {
    until: { clock: '07:00', at: NOW },
    answer: null,
    seen: null,
    nights: null,
    watch: QUIET,
    pending: null,
    history: null,
    checked: null,
    orders: null,
  };
  return {
    closed: false,
    read: () => shown,
    show(next) {
      shown = { ...shown, ...next };
      for (const ear of ears) ear();
    },
    onChange(ear) {
      ears.add(ear);
      return () => ears.delete(ear);
    },
    comeBack: () => true,
    ears: () => {},
    know: () => {},
    ring: () => null,
    gotIt: () => {},
    stop: () => {},
    close() {
      this.closed = true;
    },
  };
}

let root: Root;
const find = <T extends Element = HTMLElement>(what: string) => document.querySelector<T>(what);
const field = () => find<HTMLInputElement>('input[aria-label="Public Hyperliquid account address"]')!;
const button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(words));
const opened = () => [...nights.keys()].filter((address) => !FUNDS.some((fund) => fund.address === address));
/** Everything of the page that somebody could read later: its link, its title, what it shows and what stands in its fields. */
const traces = () =>
  [location.href, document.title, document.body.innerHTML, ...[...document.querySelectorAll('input')].map(({ value }) => value)].join('\n');

function open(hash = '') {
  history.replaceState(null, '', `/walk-away${hash}`);
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(<Page exchange={{ clock: () => NOW } as Exchange} />));
}
/** True: the page took it for itself, and the field somebody stood in got nothing. */
function paste(text: string, on: Element = document.body): boolean {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
  act(() => void on.dispatchEvent(event));
  return event.defaultPrevented;
}
const press = (what: Element | undefined | null) => act(async () => (what as HTMLElement).click());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.spyOn(history, 'pushState');
  vi.spyOn(history, 'replaceState');
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  nights.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const written = () => JSON.stringify([vi.mocked(history.pushState).mock.calls, vi.mocked(history.replaceState).mock.calls.slice(1)]);

// The first line of the pasted key looks like an address.
test('a key that was pasted by mistake leaves no trace and opens nothing', () => {
  open();
  expect(paste(`0x${KEY.slice(0, 40)}\n${KEY.slice(40)}`)).toBe(true);
  expect(find('[role=alert]')!.textContent).toContain('private key');
  expect(opened()).toEqual([]);
  expect(traces()).not.toContain(KEY.slice(0, 8));
  expect(written()).not.toContain(KEY.slice(0, 8));
});
test('a key in the link is taken out of it', () => {
  open(`#${KEY}`);
  expect(find('[role=alert]')!.textContent).toContain('private key');
  expect(traces()).not.toContain(KEY.slice(0, 8));
});

test('a pasted address opens, stays out of the link and the history, and Back leads to the first page', () => {
  open();
  paste(ONE);
  expect(location.href + document.title + written()).not.toContain(ONE.slice(2));
  expect(opened()).toEqual([ONE]);
  expect(find('#start')).toBeNull();
  expect(history.pushState).toHaveBeenCalledTimes(1);
  act(() => void dispatchEvent(new PopStateEvent('popstate')));
  expect(find('#start')).not.toBeNull();
  expect(nights.get(ONE)!.closed).toBe(true);
  paste(OTHER);
  expect(opened()).toEqual([ONE, OTHER]);
});
test('a link with an address opens it, and the address leaves the link without an entry in the history', () => {
  open(`#${ONE}`);
  expect(opened()).toEqual([ONE]);
  expect(location.href).toMatch(/\/walk-away$/);
  expect(history.pushState).not.toHaveBeenCalled();
});
test('a link to the account is made only when somebody asks, and stands there selected if the page may not copy', async () => {
  open();
  paste(ONE);
  await press(find('.change'));
  expect(traces()).not.toContain(ONE);
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce().mockRejectedValueOnce(new Error('not allowed'));
  await press(button('Copy a link'));
  expect(writeText).toHaveBeenCalledWith(`${location.origin}/walk-away#${ONE}`);
  await press(button('Link copied'));
  const link = find<HTMLInputElement>('input[readonly]')!;
  expect(link.value).toBe(`${location.origin}/walk-away#${ONE}`);
  expect([link.selectionStart, link.selectionEnd]).toEqual([0, link.value.length]);
  expect(location.href + written()).not.toContain(ONE.slice(2));
});

test('while an account is watched the page says when nobody can hear it, and asks before it closes', () => {
  open(`#${ONE}`);
  const asks = (): boolean => !dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(asks()).toBe(false);
  act(() => nights.get(ONE)!.show({ watch: WATCHING }));
  expect(find('.watch [role=alert]')!.textContent).toContain('The sound is off');
  expect(asks()).toBe(true);
  act(() => nights.get(ONE)!.show({ watch: QUIET }));
  expect(asks()).toBe(false);
});
test('while an account is watched, a paste ends nothing until somebody confirms another address', async () => {
  open(`#${ONE}`);
  const watched = nights.get(ONE)!;
  act(() => watched.show({ watch: WATCHING }));
  expect(paste('07:00', find('.until input')!)).toBe(false);
  expect(paste('07:00')).toBe(false);
  expect(paste(KEY)).toBe(false);
  expect(find('dialog')).toBeNull();

  expect(paste(OTHER)).toBe(true);
  expect(field().value).toBe(OTHER);
  expect(find('dialog')!.textContent).toContain('That watch ends');
  expect(watched.closed).toBe(false);
  act(() => void find('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(find('dialog')).toBeNull();
  expect([watched.closed, opened()]).toEqual([false, [ONE]]);

  paste(OTHER);
  await press(button('End the watch'));
  expect(find('dialog')).toBeNull();
  expect([watched.closed, opened()]).toEqual([true, [ONE, OTHER]]);
});
test.each([
  ['⌘K', () => dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, cancelable: true }))],
  ['Back', () => dispatchEvent(new PopStateEvent('popstate'))],
  [
    'a link with another address',
    () => {
      history.replaceState(null, '', `#${OTHER}`);
      dispatchEvent(new PopStateEvent('popstate'));
      dispatchEvent(new HashChangeEvent('hashchange'));
    },
  ],
])('%s asks before it ends a watch, and an alarm goes before that question', (_, happen) => {
  open(`#${ONE}`);
  const watched = nights.get(ONE)!;
  act(() => watched.show({ watch: WATCHING }));
  act(() => void happen());
  expect(find('dialog')!.textContent).toContain('That watch ends');
  expect(location.hash).toBe('');
  expect(watched.closed).toBe(false);
  const ring = { id: 'a', at: NOW, words: 'BTC reached 44,000.', way: null, market: 'BTC' };
  act(() => watched.show({ watch: { ...WATCHING, open: [ring] } }));
  expect(find('dialog')).toBeNull();
  expect(document.activeElement?.textContent).toBe('Got it');
});
