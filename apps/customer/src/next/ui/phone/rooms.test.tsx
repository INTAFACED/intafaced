// @vitest-environment happy-dom
/** The sum of a day in the phone's Activity: the day's own figure, and none while that is still being read. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Dec, Known, Live, Plug, Trade } from '../../plug.ts';
import type { Activity, ActivityAsk, Day, Drawn, Line, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { ActivityRoom } from './rooms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(value?: T): Live<T> & { set(next: T, is?: 'old' | 'known'): void } {
  let now: Known<T> = value === undefined ? { is: 'loading' } : { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next, is = 'known') {
      now = { is, value: next, at: 0 };
      all.forEach((tell) => tell());
    },
  };
}
const noon = (ago: number): number => new Date(2026, 11, 24 - ago, 12).getTime(),
  line = (id: string, what: Line['what'], ago: number, effect: Dec, fee: Dec = '0'): Line =>
    partial<Line>({ id, at: noon(ago), what, words: `TEST ${id}`, more: null, asset: 'USDC', amount: effect, effect, fee, state: 'done' }),
  day = (ago: number, booked: Dec): Day =>
    partial<Day>({
      at: new Date(noon(ago)).setHours(0, 0, 0, 0),
      booked,
      cents: Number(booked).toFixed(2),
      closed: booked,
      funding: '0',
      fees: '0',
      won: 0,
      lost: 1,
    });
/** On both days what was sent out cost a fee, which is no line of a trade. The older one lies before the month. */
const lines = [
  line('lost', 'trade', 1, '-535.66'),
  line('sent', 'withdrawal', 1, '-106', '6'),
  line('won', 'trade', 60, '12.345678901234567891'),
  line('moved', 'transfer', 60, '-1', '1'),
  line('paid', 'funding', 60, '-0.25'),
];
let drawn: ReturnType<typeof cell<Drawn>>, root: Root, box: HTMLElement;
/** The one reading that the page draws from: its days and the trades that ended. */
const read = (days: readonly Day[], trades: readonly Trade[] = []): void =>
  act(() => drawn.set({ days, weeks: [], trades, untold: [], lines, more: false, gaps: [] }));
/** What stands beside the name of each day, from the newest on. */
const sums = (): (string | null)[] => [...box.querySelectorAll('.dayof .ttl')].map((t) => t.querySelector('span')?.textContent ?? null),
  pick = (name: string): void =>
    act(() => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((b) => b.textContent === name)!.click());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: noon(0) });
  drawn = cell<Drawn>();
  const all = new Map<string, ReturnType<Money['activity']>>(),
    activity = ({ what = 'all' }: ActivityAsk = {}): ReturnType<Money['activity']> => {
      const of = { trades: ['trade'], money: ['withdrawal', 'transfer'], funding: ['funding'], all: null }[what],
        own = lines.filter((l) => !of || of.includes(l.what)),
        is = all.get(what) ?? { ...cell(partial<Activity>({ lines: own, gaps: [], more: false })), older: () => Promise.resolve(false) };
      all.set(what, is);
      return is;
    },
    plug = partial<Plug>({
      markets: cell([]),
      money: partial<Money>({ activity }),
      seen: partial<Plug['seen'] & object>({ activity: drawn }),
    });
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
  // Catches: "+$12.35" or "+$12.10" on a day before the month that came to +$11.10, because its lines leave out what a transfer cost.
  read([day(60, '11.095678901234567891'), day(1, '-541.66'), day(0, '0')]);
  expect(sums()).toEqual(['−$541.66', '+$11.10']);
  // and the figure on top is of the last thirty days alone
  expect(box.querySelector('.lead-in')?.textContent).toContain('−$541.66');
});

test('money that only moved has no sum, and funding is the sum of its payments', () => {
  read([day(1, '-541.66'), day(0, '0')]);
  pick('Money');
  expect(sums()).toEqual([null, null]);
  pick('Funding');
  expect(sums()).toEqual(['−$0.25']);
});

// Catches: a remembered empty month or a break-even close inviting someone to make a first trade.
test('the phone checks the whole history before saying no trade has ended yet', () => {
  const zero = { ...day(0, '0'), lost: 0 },
    empty: Drawn = { days: [zero], weeks: [], lines: [], trades: [], untold: [], more: false, gaps: [] },
    lead = () => box.querySelector('.lead-in')?.textContent;
  act(() => drawn.set(empty, 'old'));
  expect(lead()).toContain('Checking your trades');
  act(() => drawn.set({ ...empty, untold: [{ market: 'ETH-PERP', at: noon(60) }] }));
  expect(lead()).toContain('No trade ended in 30 days');
  act(() => drawn.set({ ...empty, untold: [{ market: 'ETH-PERP', at: noon(0) }] }));
  expect(lead()).toContain('no longer lists every trade');
  act(() =>
    drawn.set({
      ...empty,
      days: [{ ...zero, won: 1 }],
      trades: [partial<Trade>({ id: 'win', closedAt: noon(0), result: '1' })],
      untold: [{ market: 'ETH-PERP', at: noon(0) }],
    }),
  );
  expect(lead()).toContain('1 won');
  expect(lead()).toContain('some trades missing');
  read([zero], [partial<Trade>({ id: 'flat', closedAt: noon(0), result: '0' })]);
  expect(lead()).toContain('Closed trades broke even');
  read([zero]);
  expect(lead()).toContain('No trade has ended yet');
});

// Catches: "0 won, 0 lost" beside −$210,294.25, for parts that were closed of trades that are still open (seen on the beta).
test('a sum that came from closed parts says that no trade ended in full', () => {
  const closed = (of: Dec): Day => partial<Day>({ ...day(0, of), closed: of, won: 0, lost: 0 });
  read([closed('-210294.25')]);
  expect(box.textContent).toContain('No trade has ended in full yetall fees inside');
  expect(box.textContent).not.toContain('0 won');
  read([closed('0')]);
  expect(box.textContent).toContain('No trade has ended yet');
  // the month says nothing about a trade that ended before it
  read([closed('0')], [partial<Trade>({ id: 'TEST', closedAt: noon(60), result: '5' })]);
  expect(box.textContent).toContain('No trade ended in 30 days');
  expect(box.textContent).not.toContain('yet');
});
