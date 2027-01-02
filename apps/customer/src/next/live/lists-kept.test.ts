// @vitest-environment happy-dom
/** The markets and their prices stand after a reload. TEST figures. */
import { afterEach, expect, it, vi } from 'vitest';
import { keptList, startListsKept } from './lists-kept';
import type { Answer, Store } from './store';

const source = (first: Answer<string[]>) => {
  let now = first;
  const all = new Set<() => void>();
  const store: Store<Answer<string[]>> = { read: () => now, watch: (f) => (all.add(f), () => void all.delete(f)) };
  return {
    store,
    say(next: Answer<string[]>) {
      now = next;
      for (const f of all) f();
    },
  };
};
const fits = (was: unknown) => (Array.isArray(was) && was.every((one) => typeof one === 'string') ? was : null);
const NOW = Date.now();
/** A visit that read the list and left. */
function visited(name: string, at = NOW) {
  const { store } = source({ value: ['BTC'], at });
  const stop = startListsKept();
  keptList(name, store, fits).read();
  stop();
}
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

// Catches: Home and Markets empty with "The list of markets could not be read." for as long as one answer was slow (25 Dec 2026).
it('stands at once with its time, also when the newest can’t be read, and gives way to it', () => {
  visited('a');
  const next = source({ missing: 'loading' });
  const list = keptList('a', next.store, fits);
  expect(list.read()).toEqual({ value: ['BTC'], at: NOW, late: true });
  next.say({ missing: 'unread', why: 'It could not be read.' });
  expect(list.read()).toEqual({ value: ['BTC'], at: NOW, late: true });
  next.say({ value: ['BTC', 'ETH'], at: NOW + 1 });
  expect(list.read()).toEqual({ value: ['BTC', 'ETH'], at: NOW + 1 });
});
it('says nothing once it is a day old, or in a form the app no longer has', () => {
  visited('b', NOW - 25 * 3_600_000);
  expect(keptList('b', source({ missing: 'loading' }).store, fits).read()).toEqual({ missing: 'loading' });
  visited('c');
  expect(keptList('c', source({ missing: 'loading' }).store, () => null).read()).toEqual({ missing: 'loading' });
});
// Catches: charts of hours ago that stay for as long as the newest can't be read, because nothing else changed meanwhile (#20003).
it('goes by itself once its own time is over, and is written as short as its list asks', () => {
  vi.useFakeTimers({ now: NOW });
  const packs = (all: string[]) => all.slice(0, 1);
  const stop = startListsKept();
  keptList('d', source({ value: ['BTC', 'ETH'], at: NOW }).store, fits, undefined, packs).read();
  stop();
  const list = keptList('d', source({ missing: 'loading' }).store, fits, 60_000, packs);
  const told = vi.fn();
  const leave = list.watch(told);
  expect(list.read()).toEqual({ value: ['BTC'], at: NOW, late: true });
  vi.advanceTimersByTime(60_000);
  expect(told).toHaveBeenCalledOnce();
  expect(list.read()).toEqual({ missing: 'loading' });
  leave();
});

// Catches: synchronously JSON/Zod-parsing stale localStorage while a fresh head payload is already ready in RAM, or hiding fallback on error.
it('skips stale localStorage while skipStale is true on loading, and still falls back on unread', () => {
  visited('e');
  let ready = true;
  const spyFits = vi.fn(fits);
  const next = source({ missing: 'loading' });
  const list = keptList('e', next.store, spyFits, undefined, undefined, () => ready);
  expect(list.read()).toEqual({ missing: 'loading' });
  expect(spyFits).not.toHaveBeenCalled();
  // If the in-RAM payload fails validation (unread), stale fallback still activates.
  ready = false;
  next.say({ missing: 'unread', why: 'It could not be read.' });
  expect(list.read()).toEqual({ value: ['BTC'], at: NOW, late: true });
  expect(spyFits).toHaveBeenCalledOnce();
});
