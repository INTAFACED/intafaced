// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import type { Day, Drawn } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { midnight, monday, plusDays } from './activity-look.ts';
import { ActivityRoom } from './activity.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const zero = (at: number): Day => ({ at, closed: '0', funding: '0', fees: '0', booked: '0', cents: '0', soFar: '0', won: 0, lost: 0 });

// Noon of a Thursday: around midnight a time from before it is written as a date.
beforeEach(() => void vi.setSystemTime(new Date(2026, 11, 31, 12)));
afterEach(() => void vi.useRealTimers());

// Catches: an old zero inviting a first trade, or a week saying none ended beside a trade the exchange no longer lists.
test('the first-trade prompt needs a fresh empty account, the missing results belong to their own days and weeks', () => {
  const today = midnight(Date.now()),
    earlier = plusDays(today, -35),
    days = [zero(today)],
    weeks = [zero(monday(today))],
    empty: Drawn = { days, weeks, lines: [], gaps: [], trades: [], untold: [], more: false };
  const box = document.createElement('div'),
    root = createRoot(box),
    text = (selector: string) => box.querySelector(selector)!.textContent;
  const draw = (value: Drawn, is: 'known' | 'old' | { is: 'unknown'; why: string } = 'known') => {
    const plug = partial<Plug>({
      markets: still({ is: 'known', value: [], at: today }),
      seen: partial<NonNullable<Plug['seen']>>({ activity: still<Drawn>(typeof is === 'string' ? { is, value, at: today } : is) }),
    });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <ActivityRoom trail={[]} back={() => {}} shut={() => {}} />
        </HouseIs.Provider>,
      ),
    );
  };
  draw(empty, 'old');
  expect(box.querySelector('.a-begin')).toBeNull();
  expect(text('.a-lead')).toContain('Checking your trades');
  expect(text('.a-week:not([disabled])')).not.toContain('no closed trades');
  draw(empty);
  expect(box.querySelector('.a-begin')).not.toBeNull();
  const flat = {
    id: 'flat',
    market: 'ETH-PERP',
    side: 'long',
    size: '1',
    entry: '100',
    exit: '100',
    openedAt: today,
    closedAt: today + 1,
    result: '0',
    ended: 'by hand',
  } as const;
  const winner = { ...flat, result: '1', exit: '101' };
  // Catches: one fee hiding every day, a partial day shown as a win or a fee shown with the opposite sign.
  const mixed = {
    ...zero(today),
    closed: '10',
    funding: '-1',
    fees: '-0.25',
    booked: '8.75',
    cents: '8.75',
    soFar: '8.75',
    missingFees: 1,
    won: 1,
  };
  draw({
    ...empty,
    trades: [{ ...winner, exit: '110', result: '9.75' }],
    days: [{ ...zero(plusDays(today, -1)), fees: '-2', booked: '-2', cents: '-2' }, mixed],
    weeks: [{ ...mixed, at: monday(today) }],
  });
  expect(text('.a-made')).toContain('Known subtotal');
  expect(text('.a-made')).toContain('1 network fee missing');
  expect(text('.a-facts')).toContain('Closed before fees+$10.00');
  expect(text('.a-facts')).toContain('Funding−$1.00');
  expect(text('.a-facts')).toContain('Known fees−$2.25');
  expect(text(`[data-day="${today}"]`)).toContain('Unknown');
  expect(text('.a-week:not([disabled])')).toContain('Unknown');
  expect(text(`[data-day="${plusDays(today, -1)}"]`)).toContain('−$2.00');
  draw({ ...empty, days: [], weeks: [], uncounted: 'A fee cannot be counted.', trades: [winner] });
  expect(text('.a-lead')).toContain('1 of 1');
  const won = { ...empty, days: [{ ...days[0]!, won: 1 }], weeks: [{ ...weeks[0]!, won: 1 }], trades: [winner] };
  draw(won, 'old');
  // the last visit's figures stand as they were: the headline says once until when they go
  expect(text('.a-week:not([disabled])')).toMatch(/1 of 1 won$/);
  expect(box.querySelector('.a-split')).not.toBeNull();
  expect(text('.a-lead')).toMatch(/until \d\d:\d\d/);
  draw({ ...won, untold: [{ market: 'BTC-PERP', at: today + 2 }] });
  expect(text('.a-week:not([disabled])')).toContain('1 of 1 won (partial)');
  expect(text('.a-lead')).toContain('1 of 1 counted');
  expect(box.querySelector('.a-split')).toBeNull();
  draw({ ...empty, trades: [flat] });
  expect(text('.a-week:not([disabled])')).toContain('0 of 1 won');
  expect(text('.a-lead')).toContain('0 of 1');
  draw({ ...empty, untold: [{ market: 'ETH-PERP', at: today + 1 }] });
  expect(box.querySelector('.a-begin')).toBeNull();
  expect(text('.a-from')).toContain('Without ETH');
  expect(text('.a-week:not([disabled])')).toContain('trades missing');
  expect(box.querySelector('[data-day]')!.getAttribute('aria-label')).toContain('trades missing');

  draw({
    ...empty,
    days: [zero(earlier), ...days],
    weeks: [zero(monday(earlier)), ...weeks],
    untold: [{ market: 'ETH-PERP', at: earlier }],
  });
  expect(text('.a-lead')).toContain('No closed trades in these weeks');
  expect(text('.a-week:not([disabled])')).not.toContain('trades missing');
  act(() => box.querySelector<HTMLButtonElement>('[aria-label="Earlier weeks"]')!.click());
  expect(text('.a-week:not([disabled])')).toContain('trades missing');
  expect(text('.a-from')).toContain('Without ETH');
  // Catches: one source that can't be read saying the same sentence in every part of the page.
  draw(empty, { is: 'unknown', why: 'Your trades at the exchange couldn’t be read.' });
  expect(box.textContent!.split('couldn’t be read').length - 1).toBe(1);
  for (const part of ['.a-from', '.a-best', '.a-worst']) expect(text(part)).not.toContain('read');
  act(() => root.unmount());
});

// Catches: "No trade has ended in full yet", "Parts closed" and "None yet" beside two trades that a copy closed (#22497).
test('what a copy closed is said to be the copy’s, and the count beside own trades says whose it is', () => {
  const today = midnight(Date.now()),
    copied = { ...zero(today), closed: '-24.39', ideas: '-24.39', fees: '-3.71', booked: '-28.1', cents: '-28.1', soFar: '-28.1' },
    box = document.createElement('div'),
    root = createRoot(box),
    text = (selector: string) => box.querySelector(selector)!.textContent;
  const draw = (one: Day, trades: Drawn['trades'] = []) => {
    const value: Drawn = { days: [one], weeks: [{ ...one, at: monday(today) }], lines: [], gaps: [], trades, untold: [], more: false },
      plug = partial<Plug>({
        markets: still({ is: 'known', value: [], at: today }),
        seen: partial<NonNullable<Plug['seen']>>({ activity: still<Drawn>({ is: 'known', value, at: today }) }),
      });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <ActivityRoom trail={[]} back={() => {}} shut={() => {}} />
        </HouseIs.Provider>,
      ),
    );
  };
  draw(copied);
  expect(box.textContent).not.toMatch(/No trade|no trade|Parts closed|None yet/);
  expect(text('.a-lead')).toContain('Closed by your ideas and copies.');
  expect(text('.a-facts')).toContain('Closed before fees−$24.39');
  expect(text('.a-facts')).toContain('Fees−$3.71');
  expect(text('.a-week:not([disabled])')).toContain('by ideas and copies');
  expect(text('.a-from')).toContain('Their trades are in the list.');
  expect(text('.a-best')).toContain('None of your own.');
  const own = {
    id: 'own',
    market: 'ETH-PERP',
    side: 'long',
    size: '1',
    entry: '100',
    exit: '105',
    openedAt: today,
    closedAt: today + 1,
    result: '5',
    ended: 'by hand',
  } as const;
  draw({ ...copied, closed: '-19.39', booked: '-23.1', cents: '-23.1', soFar: '-23.1', won: 1 }, [own]);
  expect(text('.a-week:not([disabled])')).toContain('1 of 1 own won');
  expect(text('.a-facts')).toContain('Own win rate, after fees');
  expect(text('.a-from')).toContain('ideas, copies, open trades, fees');
  act(() => root.unmount());
});
