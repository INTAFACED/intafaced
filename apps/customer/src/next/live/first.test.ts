/** What is asked before a page knows everything about who opened it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startFirst } from './first';
import type { Store } from './store';

const here = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => void all.delete(tell)),
    set(next) {
      now = next;
      for (const tell of all) tell();
    },
  };
};
type Owner = { address: string | null; unknown: boolean };
const ASKED: Owner = { address: null, unknown: true };
/** A page of somebody whose wallet this device saw at their last visit, or never. `asks`: whose account is being read. */
function page(user: string | null, last: Readonly<Record<string, string>>) {
  const [userId, owner, asks] = [here(user), here<Owner>(ASKED), new Set<string>()];
  const of = (address: string, whose: string) => [
    { read: () => null, watch: () => (asks.add(`${whose} ${address}`), () => void asks.delete(`${whose} ${address}`)) },
  ];
  const stop = startFirst({ userId, owner, last: (one) => last[one] ?? null, of });
  return { userId, owner, asks: () => [...asks], stop };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('asks for the wallet of the last visit at once, and only once when it is still theirs', () => {
  const now = page('ann', { ann: '0xann' });
  expect(now.asks()).toEqual(['ann 0xann']);
  now.owner.set({ address: '0xann', unknown: false });
  expect(now.asks()).toEqual(['ann 0xann']);
});

// Catches: the account of the last person who used this browser, or a wallet somebody no longer has, being read on and on.
it('leaves the old wallet the moment it is another one, somebody else signs in, or nobody is', () => {
  const now = page('ann', { ann: '0xold', ben: '0xben' });
  now.owner.set({ address: '0xnew', unknown: false });
  expect(now.asks()).toEqual(['ann 0xnew']);
  now.owner.set(ASKED);
  now.userId.set('ben');
  expect(now.asks()).toEqual(['ben 0xben']);
  now.userId.set(null);
  expect(now.asks()).toEqual([]);
});

it('waits for the wallet of somebody this device doesn’t know, and asks nothing for one who has none', () => {
  const now = page('eve', { ann: '0xann' });
  expect(now.asks()).toEqual([]);
  now.owner.set({ address: '0xeve', unknown: false });
  expect(now.asks()).toEqual(['eve 0xeve']);

  const none = page('ann', { ann: '0xann' });
  none.owner.set({ address: null, unknown: false });
  expect(none.asks()).toEqual([]);
});

it('lets go once the page asks for itself, and doesn’t begin again', () => {
  const now = page('ann', { ann: '0xann' });
  vi.advanceTimersByTime(60_000);
  expect(now.asks()).toEqual([]);
  now.owner.set({ address: '0xann', unknown: false });
  expect(now.asks()).toEqual([]);

  const left = page('ann', { ann: '0xann' });
  left.stop();
  expect(left.asks()).toEqual([]);
});
