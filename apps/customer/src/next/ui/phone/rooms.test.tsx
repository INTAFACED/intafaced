// @vitest-environment happy-dom
/** The sum of a day in the phone's Activity while the month's own figures are still being read. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Dec, Known, Live, Plug } from '../../plug.ts';
import type { Activity, ActivityAsk, Day, Line, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { ActivityRoom } from './rooms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(value?: T): Live<T> & { set(next: T): void } {
  let now: Known<T> = value === undefined ? { is: 'loading' } : { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = { is: 'known', value: next, at: 0 };
      all.forEach((tell) => tell());
    },
  };
}
const noon = (ago: number): number => new Date(2026, 11, 24 - ago, 12).getTime(),
  line = (id: string, what: Line['what'], ago: number, effect: Dec, fee: Dec = '0'): Line =>
    partial<Line>({ id, at: noon(ago), what, words: `TEST ${id}`, more: null, asset: 'USDC', amount: effect, effect, fee, state: 'done' }),
  day = (ago: number, booked: Dec): Day =>
    partial<Day>({ at: new Date(noon(ago)).setHours(0, 0, 0, 0), booked, soFar: booked, won: 0, lost: 1 });
/** Yesterday a trade lost and what was sent out cost a fee, which is no line of a trade. The older day lies before the month. */
const lines = [
  line('lost', 'trade', 1, '-535.66'),
  line('sent', 'withdrawal', 1, '-106', '6'),
  line('won', 'trade', 60, '12.345678901234567891'),
];
let days: ReturnType<typeof cell<readonly Day[]>>, root: Root, box: HTMLElement;
/** What stands beside the name of each day, from the newest on. */
const sums = (): (string | null)[] => [...box.querySelectorAll('.dayof .ttl')].map((t) => t.querySelector('span')?.textContent ?? null),
  pick = (name: string): void =>
    act(() => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((b) => b.textContent === name)!.click());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: noon(0) });
  days = cell<readonly Day[]>();
  const all = new Map<string, ReturnType<Money['activity']>>(),
    activity = ({ what = 'all' }: ActivityAsk = {}): ReturnType<Money['activity']> => {
      const own = lines.filter((l) => what === 'all' || (what === 'money') === (l.what === 'withdrawal')),
        is = all.get(what) ?? { ...cell(partial<Activity>({ lines: own, gaps: [], more: false })), older: () => Promise.resolve(false) };
      all.set(what, is);
      return is;
    },
    plug = partial<Plug>({ trades: cell([]), markets: cell([]), money: partial<Money>({ activity, days: () => days }) });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <ActivityRoom />
      </HouseIs.Provider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});

// Catches: "Yesterday −$535.66" for eight seconds on an account with a long history, and then −$541.66 over the same lines (24 Dec 2026).
test.each(['All', 'Trades'])('under %s a day has no sum until its own is read, and never another one before it', (name) => {
  pick(name);
  expect(box.textContent).toContain('Yesterday');
  expect(sums()).toEqual([null, null]);
  act(() => days.set([day(1, '-541.66'), day(0, '0')]));
  // The day before the month is in no figure of it: it gets what its lines come to.
  expect(sums()).toEqual(['−$541.66', '+$12.35']);
});
