// @vitest-environment happy-dom
/** What the screens keep while the next answer is on its way must be of the same account. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import type { Known, Live, Plug } from '../../plug.ts';
import type { Activity, Line, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { memory } from '../desk/after/memory.ts';
import { List } from './activity-list.tsx';
import { NOTHING, RoomIs, type Room } from './activity-look.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 0 });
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
const line = (id: string, words: string): Line =>
  partial<Line>({
    id,
    at: 1_000,
    what: 'trade',
    words,
    market: 'ETH-PERP',
    amount: '1',
    state: 'done',
    effect: '1',
    fee: '0',
    where: 'trading',
  });
const did = (...lines: Line[]): Known<Activity> =>
  known({
    lines,
    sums: { in: '0', out: '0', closed: '1', funding: '0', fees: '0', earned: '1', net: '1', lines: lines.length },
    gaps: [],
    more: false,
  });

// Catches: the trades of a cleared copy on the list of the person's own account for as long as the exchange took to answer.
test('the lines of another account go as soon as the next one is read', () => {
  const happened = cell<Activity>(did(line('1', 'ETH-PERP sold')));
  const live = { ...happened, older: () => Promise.resolve(false) };
  const plug = partial<Plug>({ money: partial<Money>({ activity: () => live }), markets: cell(known([])) });
  const box = document.createElement('div');
  const root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <RoomIs.Provider value={partial<Room>({ look: NOTHING, put: () => undefined })}>
          <List days={new Map()} trades={[]} />
        </RoomIs.Provider>
      </HouseIs.Provider>,
    ),
  );
  expect(box.textContent).toContain('one line');
  act(() => happened.set({ is: 'loading' }));
  expect(box.textContent).not.toContain('one line');
  expect(box.textContent).toContain('Reading what happened');
  act(() => root.unmount());
});

// Catches: what the person's own account made while they were away, standing over the copy that took its place.
test('what an absence made goes with the account it was made on', () => {
  const kept = memory(partial<Plug>({}));
  expect(kept.made(5, known('12'))).toBe('12');
  expect(kept.made(5, { is: 'unknown', why: 'No answer.' })).toBe('12');
  expect(kept.made(5, { is: 'loading' })).toBeNull();
  expect(kept.made(5, known('3'))).toBe('3');
});
