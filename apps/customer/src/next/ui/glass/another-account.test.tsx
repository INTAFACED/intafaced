// @vitest-environment happy-dom
/** What the screens keep while the next answer is on its way must be of the same account. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Known, Live, Plug } from '../../plug.ts';
import type { Copied, CopiedPast, CopyNow, CopyPart } from '../../plug/copy.ts';
import type { Activity, Day, Drawn, Line, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { WhatChanged } from '../columns/state.tsx';
import { memory } from '../desk/after/memory.ts';
import { List } from './activity-list.tsx';
import { NOTHING, RoomIs, midnight, plusDays, type Room } from './activity-look.ts';
import { ActivityRoom } from './activity.tsx';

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

// Catches: an unread past mistaken for no trades, lifetime money above five weeks and missing trades counted as none.
test('Activity reads the headline, days and exceptions together, including when paging back to a partial close', () => {
  const activity = cell<Drawn>({ is: 'loading' });
  const plug = partial<Plug>({ markets: cell(known([])), seen: partial<NonNullable<Plug['seen']>>({ activity }) });
  const box = document.createElement('div'),
    root = createRoot(box),
    text = (selector: string) => box.querySelector(selector)!.textContent,
    total = () => text('.a-made strong');
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <ActivityRoom trail={[]} back={() => {}} shut={() => {}} />
      </HouseIs.Provider>,
    ),
  );
  expect(total()).toBe('…');
  expect(text('.a-why')).toContain('Reading your days');
  const noFalseEmpty = () => {
    for (const panel of ['.a-from', '.a-best', '.a-worst']) expect(text(panel)).not.toMatch(/None yet|No trade ended|Reading your trades/);
  };
  noFalseEmpty();
  act(() => activity.set({ is: 'unknown', why: 'History is unavailable.' }));
  expect(total()).toBe('–');
  expect(text('.a-why')).toContain('History is unavailable.');
  noFalseEmpty();

  const today = midnight(Date.now());
  const days = Array.from({ length: 36 }, (_, i): Day => {
    const closed = i === 0 ? '-4' : i === 35 ? '7.25' : '0';
    return {
      at: plusDays(today, i - 35),
      closed,
      funding: '0',
      fees: '0',
      booked: closed,
      cents: closed,
      soFar: i === 35 ? '3.25' : '-4',
      won: 0,
      lost: 0,
    };
  });
  const empty: Drawn = { days: [], weeks: [], trades: [], lines: [], gaps: [], more: false, untold: [] };
  act(() => activity.set(known({ ...empty, uncounted: 'A sale has no known cost.' })));
  expect(text('.a-why')).toContain('A sale has no known cost.');
  expect(total()).not.toContain('$');
  const zero = { ...empty, days: [{ ...days[1]!, at: today, soFar: '0' }] };
  act(() => activity.set(known(zero)));
  expect(total()).toBe('$0.00');
  expect(box.querySelector('.a-begin')).not.toBeNull();
  act(() => activity.set({ is: 'old', value: { ...empty, days }, at: plusDays(today, -1) }));
  expect(total()).toBe('+$7.25');
  expect(text('.a-from')).toContain('Checking your trades');
  act(() => activity.set(known({ ...empty, days, untold: [{ market: 'ETH-PERP', at: today }] })));
  expect(total()).toBe('+$7.25');
  expect(text('.a-from')).toContain('Without ETH');
  for (const panel of ['.a-best', '.a-worst']) expect(text(panel)).toContain('without one trade');
  expect(text('.a-lead')).not.toContain('Parts closed');

  act(() => box.querySelector<HTMLButtonElement>('[aria-label="Earlier weeks"]')!.click());
  expect(total()).toBe('−$4.00');
  expect(text('.a-from')).not.toContain('Without ETH');
  expect(text('.a-lead')).toContain('Parts closed');
  act(() => activity.set({ is: 'loading' }));
  expect(total()).toBe('…');
  expect(box.querySelector('[data-day]')).toBeNull();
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

// Catches: "It takes longer than usual" on the first screen of a fresh copy, as if something were wrong (a trader on the beta, 25 Dec 2026).
test('the last day of a fresh copy says that its past is still on its way until it stands there, and nobody else reads that', () => {
  vi.useFakeTimers();
  const copied = (state: 'coming' | 'here') =>
    known<CopyNow>({
      at: 'copied',
      made: partial<Copied>({ past: partial<CopiedPast>({ state }) }),
      found: null,
      asks: null,
      refused: null,
    });
  const now = cell<CopyNow>(copied('coming'));
  const plug = partial<Plug>({ copy: partial<CopyPart>({ now }) });
  const box = document.createElement('div');
  const root = createRoot(box);
  const draw = (key: string) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <WhatChanged key={key} of={[cell({ is: 'loading' })]} />
        </HouseIs.Provider>,
      ),
    );
  draw('a fresh copy');
  expect(box.textContent).toBe('Reading what changed…');
  act(() => void vi.advanceTimersByTime(10_000));
  expect(box.textContent).toBe('Reading what changed… What happened before the copy is still on its way.');
  // it has come, and the page reads the figures
  act(() => now.set(copied('here')));
  expect(box.textContent).toBe('Reading what changed… What happened before the copy is still on its way.');
  draw('a later visit');
  act(() => void vi.advanceTimersByTime(10_000));
  expect(box.textContent).toBe('Still reading what changed…');
  act(() => root.unmount());
  vi.useRealTimers();
});
