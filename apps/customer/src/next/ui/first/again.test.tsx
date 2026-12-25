// @vitest-environment happy-dom
/** Home opened again over a copy. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Account, Known, Live, Plug } from '../../plug.ts';
import type { Copied, CopyPart, Found } from '../../plug/copy.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { FirstHome, ReadLine } from './book.tsx';
import type { First } from './entry.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const HOUR = 3_600_000,
  READ = Date.now() - 2 * HOUR,
  LEFT = Date.now() - HOUR;
const known = <T,>(value: T, at = Date.now()): Known<T> => ({ is: 'known', value, at });
function cell<T>(first: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = next;
      all.forEach((tell) => tell());
    },
  };
}
const worth = (everything: string): Account => partial<Account>({ everything });

// Catches: the sum of the public read of two hours ago coming back over their own, as if it were of now, until every part was read again.
it('stands on their own last figure, says from when it is, and never goes back to the public read', () => {
  const account = cell<Account>({ is: 'loading' }),
    seen = cell<Account>({ is: 'old', value: worth('5200'), at: LEFT });
  const plug = partial<Plug>({
    quotes: cell({ is: 'loading' }),
    markets: cell({ is: 'loading' }),
    who: cell({ is: 'loading' }),
    positions: cell({ is: 'loading' }),
    holdings: cell({ is: 'loading' }),
    orders: cell({ is: 'loading' }),
    account,
    seen: { account: seen, holdings: cell({ is: 'loading' }) },
    worth: () => cell({ is: 'loading' }),
  });
  const publicRead = partial<Plug>({
    quotes: plug.quotes,
    markets: plug.markets,
    who: plug.who,
    positions: cell(known([])),
    holdings: cell(known([])),
    orders: cell(known([])),
    account: cell(known(worth('5000'), READ)),
  });
  const made = partial<Copied>({ address: null, at: READ, copied: READ, past: null });
  const first = partial<First>({
    active: true,
    copied: false,
    waits: false,
    copy: partial<CopyPart>({ view: () => publicRead }),
    now: { at: 'copied', made, found: partial<Found>({ address: null, at: READ, history: null }), asks: null, refused: null },
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  const draw = () =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <FirstHome first={first}>
            <ReadLine />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
  const head = () => box.querySelector('.hero-sum')!.textContent;
  draw();
  expect(head()).toMatch(/^What you had .+\$5,200\.00Reading your account…$/);

  // the first of the four answers is there, and the others still aren't
  act(() => {
    account.set(known(worth('5300')));
    seen.set(known(worth('5300')));
  });
  expect(head()).toContain('$5,300.00');
  expect(head()).not.toContain('What you had');

  // another room and back
  act(() => root.render(null));
  draw();
  expect(head()).toContain('$5,300.00');
  act(() => root.unmount());
});
