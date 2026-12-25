// @vitest-environment happy-dom
/** The sum of a day in the phone's Activity: the day's own figure, and none while that is still being read. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Dec, Known, Live, Plug, Trade } from '../../plug.ts';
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
/** On both days what was sent out cost a fee, which is no line of a trade. The older one lies before the month. */
const lines = [
  line('lost', 'trade', 1, '-535.66'),
  line('sent', 'withdrawal', 1, '-106', '6'),
  line('won', 'trade', 60, '12.345678901234567891'),
  line('moved', 'transfer', 60, '-1', '1'),
  line('paid', 'funding', 60, '-0.25'),
];
type Days = ReturnType<typeof cell<readonly Day[]>>;
/** `asked`: how far back the days were asked for. */
let days: Days, ever: Days, ended: ReturnType<typeof cell<readonly Trade[]>>, asked: Set<string>, root: Root, box: HTMLElement;
/** What stands beside the name of each day, from the newest on. */
const sums = (): (string | null)[] => [...box.querySelectorAll('.dayof .ttl')].map((t) => t.querySelector('span')?.textContent ?? null),
  pick = (name: string): void =>
    act(() => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((b) => b.textContent === name)!.click());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: noon(0) });
  days = cell<readonly Day[]>();
  ever = cell<readonly Day[]>();
  ended = cell<readonly Trade[]>([]);
  asked = new Set();
  const all = new Map<string, ReturnType<Money['activity']>>(),
    activity = ({ what = 'all' }: ActivityAsk = {}): ReturnType<Money['activity']> => {
      const of = { trades: ['trade'], money: ['withdrawal', 'transfer'], funding: ['funding'], all: null }[what],
        own = lines.filter((l) => !of || of.includes(l.what)),
        is = all.get(what) ?? { ...cell(partial<Activity>({ lines: own, gaps: [], more: false })), older: () => Promise.resolve(false) };
      all.set(what, is);
      return is;
    },
    past: Money['days'] = (range) => (asked.add(range), range === 'ALL' ? ever : days),
    plug = partial<Plug>({ trades: ended, markets: cell([]), money: partial<Money>({ activity, days: past }) });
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
  expect(asked).toEqual(new Set(['1M']));
  // The month doesn't wait for the days before it.
  act(() => days.set([day(1, '-541.66'), day(0, '0')]));
  expect(sums()).toEqual(['−$541.66', null]);
  // Catches: "+$12.35" or "+$12.10" on a day before the month that came to +$11.10, because its lines leave out what a transfer cost.
  act(() => ever.set([day(60, '11.095678901234567891'), day(1, '-541.66'), day(0, '0')]));
  expect(sums()).toEqual(['−$541.66', '+$11.10']);
});

test('money that only moved has no sum, and funding is the sum of its payments', () => {
  act(() => days.set([day(1, '-541.66'), day(0, '0')]));
  pick('Money');
  expect(sums()).toEqual([null, null]);
  pick('Funding');
  expect(sums()).toEqual(['−$0.25']);
});

test('the whole past is read only when a day stands there that the month doesn’t reach', () => {
  act(() => days.set([day(61, '0'), day(60, '11.095678901234567891'), day(1, '-541.66'), day(0, '0')]));
  expect(sums()).toEqual(['−$541.66', '+$11.10']);
  expect(asked).toEqual(new Set(['1M']));
});

// Catches: "0 won, 0 lost" beside −$210,294.25, for parts that were closed of trades that are still open (seen on the beta).
test('a sum that came from closed parts says that no trade ended in full', () => {
  const closed = (of: Dec): Day => partial<Day>({ ...day(0, of), closed: of, won: 0, lost: 0 });
  act(() => days.set([closed('-210294.25')]));
  expect(box.textContent).toContain('No trade has ended in full yetall fees inside');
  expect(box.textContent).not.toContain('0 won');
  act(() => days.set([closed('0')]));
  expect(box.textContent).toContain('No trade has ended yet');
  // the month says nothing about a trade that ended before it
  act(() => ended.set([partial<Trade>({ id: 'TEST', closedAt: noon(60), result: '5' })]));
  expect(box.textContent).toContain('No trade ended in 30 days');
  expect(box.textContent).not.toContain('yet');
});
