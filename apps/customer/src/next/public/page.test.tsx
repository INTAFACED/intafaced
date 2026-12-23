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
const KEY = '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318';
const QUIET = showWatch(null, NOW);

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
