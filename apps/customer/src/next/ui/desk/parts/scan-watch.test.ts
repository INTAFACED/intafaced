// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Known, Market, Plug, Quote, Who } from '../../../plug';
import type { WatchedScan } from '../../../plug/scans';
import { BenchContext, type Bench } from '../boxes/Boxes';
import { kinds } from '../boxes/desks';
import { Store } from '../boxes/store';
import { Engine } from '../core';
import { useScanWatch } from './scan-watch';
import { settled, type Scan, useScans } from './scans';
import { scannerFeed } from './scanner-feed';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T>(value: Partial<T>) => value as T;
function live<T>(value: T) {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const listeners = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (listeners.add(f), () => void listeners.delete(f)),
    count: () => listeners.size,
    put(next: T, is: 'known' | 'old' = 'known') {
      now = { is, value: next, at: Date.now() };
      for (const f of listeners) f();
    },
  };
}
const scan: Scan = {
  id: 'one',
  name: 'Rising',
  set: settled({ floor: 0, chartLimit: 3, when: [{ of: 'day', way: 'above', than: 2 }] }),
};
const second = { ...scan, id: 'two', name: 'Another' };
const ids = ['BTC', 'SOL', 'XRP', 'ETH'];
const prices = (eth: string | null) =>
  Object.fromEntries(
    ids.map((coin) => [coin + '-PERP', partial<Quote>({ mark: '100', volume24h: '1000000', change24h: coin === 'ETH' ? eth : '0.1' })]),
  );
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

function start(initial: string | null = '0') {
  const store = new Store(kinds, null, undefined, () => [], undefined, 'scan'),
    quotes = live(prices(initial)),
    listing = live(partial<Quote>({ mark: '100' })),
    who = live<Who>({ as: 'person', name: 'one', blocked: null }),
    account = live<string | null>('first'),
    plug = partial<Plug>({
      mode: 'test',
      who,
      noticeScope: account,
      markets: live(ids.map((base) => partial<Market>({ base, id: base + '-PERP', kind: 'perp', group: 'crypto', open: true }))),
      quotes,
      quote: (id) => (id === 'ETH-PERP' ? listing : live(partial<Quote>({ mark: '100' }))),
      lately: live({}),
    }),
    note = vi.fn(),
    subscribe = vi.spyOn(scannerFeed(plug), 'watch');
  let watch: ReturnType<typeof useScanWatch>, saved: ReturnType<typeof useScans>;
  function Panel() {
    saved = useScans();
    watch = useScanWatch(plug, (s) => note(s));
    return null;
  }
  act(() =>
    root.render(
      createElement(
        Engine.Provider,
        { value: plug },
        createElement(BenchContext.Provider, { value: partial<Bench>({ store }) }, createElement(Panel)),
      ),
    ),
  );
  const save = (...all: Scan[]) => act(() => void saved.edit(() => all));
  save(scan, second);
  return {
    account,
    who,
    store,
    quotes,
    listing,
    subscribe,
    note,
    save,
    toggle: (one = scan) => act(() => watch.toggle(one)),
    watching: (one = scan) => watch.watching(one),
    tick: (day: string | null, status: 'known' | 'old' = 'known') =>
      act(() => {
        quotes.put(prices(day), status);
        vi.advanceTimersByTime(3000);
      }),
  };
}

// Catches: closing Search stopped the watch, or every price tick repeated all current matches.
test('one shared subscription, silent baseline, all results beyond three charts and one notice per crossing', () => {
  const desk = start();
  expect(desk.subscribe).not.toHaveBeenCalled();
  desk.toggle();
  expect(desk.note).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('while this desk stays open'));
  desk.toggle(second);
  expect(desk.subscribe).toHaveBeenCalledTimes(1);
  expect(desk.quotes.count()).toBe(1);
  expect(desk.listing.count()).toBe(0);
  desk.note.mockClear();
  act(() => desk.quotes.put(prices('0.03')));
  expect(desk.note).not.toHaveBeenCalled();
  act(() => void vi.advanceTimersByTime(3000));
  expect(desk.note).toHaveBeenCalledExactlyOnceWith('New matches · Rising · ETH / Another · ETH');
  desk.tick('0.04');
  expect(desk.note).toHaveBeenCalledTimes(1);
  desk.toggle();
  expect(desk.note).toHaveBeenLastCalledWith('Stopped watching Rising.');
  expect(desk.quotes.count()).toBe(1);
  desk.tick('0');
  desk.tick('0.03');
  expect(desk.note).toHaveBeenLastCalledWith('New matches · Another · ETH');
  desk.toggle(second);
  expect(desk.quotes.count()).toBe(0);
  expect(desk.watching(second)).toBe(false);
});

test('unknown, stale and first-seen prices never manufacture an exit or a match', () => {
  const desk = start(null);
  desk.toggle();
  expect(desk.note).toHaveBeenCalledWith(expect.stringContaining('1 unknown'));
  desk.note.mockClear();
  desk.tick('0.03');
  desk.tick(null);
  desk.tick('0.03');
  desk.tick('0', 'old');
  desk.tick('0.03');
  desk.listing.put(partial<Quote>({ mark: '100' }), 'old');
  desk.tick('0');
  desk.listing.put(partial<Quote>({ mark: '100' }));
  desk.tick('0.03');
  expect(desk.note).not.toHaveBeenCalled();
  desk.tick('0');
  desk.tick(null);
  desk.tick('0.03', 'old');
  desk.listing.put(partial<Quote>({ mark: '100' }), 'old');
  desk.tick('0.03');
  desk.listing.put(partial<Quote>({ mark: '100' }));
  expect(desk.note).not.toHaveBeenCalled();
  desk.tick('0.03');
  expect(desk.note).toHaveBeenCalledExactlyOnceWith('New matches · Rising · ETH');
});

test('deleting or rewriting one scan never carries the old opt-in to a new rule', () => {
  const desk = start();
  desk.toggle();
  desk.toggle(second);
  desk.save({ ...scan, set: settled({ floor: 0 }) }, second);
  expect(desk.watching()).toBe(false);
  expect(desk.watching(second)).toBe(true);
  desk.save(scan);
  expect(desk.watching()).toBe(false);
  expect(desk.quotes.count()).toBe(0);
  desk.note.mockClear();
  desk.tick('0.03');
  expect(desk.note).not.toHaveBeenCalled();
});

test.each(['person', 'account', 'desk', 'close'])('the watch ends on a change of %s', (change) => {
  const desk = start();
  desk.toggle();
  desk.note.mockClear();
  act(() => {
    if (change === 'account') desk.account.put('next');
    if (change === 'person') desk.who.put({ as: 'person', name: 'next', blocked: null });
    if (change === 'desk') desk.store.open('execution');
    if (change === 'close') root.render(null);
  });
  expect(desk.quotes.count()).toBe(0);
  desk.tick('0.03');
  expect(desk.note).not.toHaveBeenCalled();
});

// Catches: a scan that is watched here only, with the app closed for nothing, where our service could watch it; one watched twice; and a changed scan
// shown as watched while our service still asks the old rules.
test('our service watches a scan where it can, and this desk only where it can’t', async () => {
  const kept = live<readonly WatchedScan[]>([]),
    began = vi.fn(async ({ id, name, ask }: { id: string; name: string; ask: WatchedScan['ask'] }) => {
      kept.put([{ id: 'w', scanId: id, name, ask, says: '', paused: false, why: null, rang: null }]);
      return { words: `Watching ${name}.` };
    }),
    removed = vi.fn(async (id: string) => (kept.put([]), { id })),
    plug = partial<Plug>({
      mode: 'test',
      who: live<Who>({ as: 'person', name: 'one', blocked: null }),
      noticeScope: live<string | null>('first'),
      markets: live([]),
      quotes: live({}),
      lately: live({}),
      scanAlerts: { ...kept, start: began, pause: vi.fn(), remove: removed },
    }),
    store = new Store(kinds, null, undefined, () => [], undefined, 'scan'),
    note = vi.fn(),
    looks = vi.spyOn(scannerFeed(plug), 'watch');
  let watch!: ReturnType<typeof useScanWatch>, saved!: ReturnType<typeof useScans>;
  function Panel() {
    saved = useScans();
    watch = useScanWatch(plug, (s) => note(s));
    return null;
  }
  act(() =>
    root.render(
      createElement(
        Engine.Provider,
        { value: plug },
        createElement(BenchContext.Provider, { value: partial<Bench>({ store }) }, createElement(Panel)),
      ),
    ),
  );
  act(() => void saved.edit(() => [scan]));
  expect(watch.away()).toBe(true);
  await act(async () => watch.toggle(scan));
  expect(began).toHaveBeenCalledTimes(1);
  expect(note).toHaveBeenLastCalledWith('Watching Rising.');
  expect(watch.watching(scan)).toBe(true);
  expect(looks).not.toHaveBeenCalled();
  expect(watch.watching({ ...scan, set: settled({ floor: 0, when: [{ of: 'day', way: 'above', than: 3 }] }) })).toBe(false);
  await act(async () => watch.toggle(scan));
  expect(removed).toHaveBeenCalledWith('w');
  expect(watch.watching(scan)).toBe(false);
});
