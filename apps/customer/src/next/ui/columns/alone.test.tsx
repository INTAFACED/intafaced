// @vitest-environment happy-dom
/** The card on Home and "Am I safe?" are about one account, so they never say two things (#18861). TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Order, OverTime, Plug, Position, Spread, Who } from '../../plug.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { aloneBut, aloneTitle, useAlone } from './alone.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
function cell<T>(first: Known<T>) {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell: () => void) => (all.add(tell), () => void all.delete(tell)),
    set: (next: Known<T>) => {
      now = next;
      all.forEach((tell) => tell());
    },
    listeners: () => all.size,
  };
}
const trade = (over: Partial<Position> = {}): Position =>
  ({ market: 'ETH-PERP', side: 'long', size: '1', profit: '1', guardsRead: 'known', stop: { trigger: '1500' }, ...over }) as Position;
const words = '1 stop stays at the exchange.';
const PROGRAM: Walk = { is: 'cant tell', words: 'I can’t tell', line: '1 program may trade this account.', fix: null };
const GO: Walk = { is: 'go', words: 'You can go', line: 'Every trade has its stop.', fix: null };
const leaving = (walk?: Walk): Known<Leaving> =>
  known({ words, stays: { stops: 1, targets: 0, orders: 0 }, ends: 0, bare: [], fix: null, ...(walk ? { walk } : {}) });

function card(asks = true) {
  const parts = {
    walkAway: cell(leaving()),
    spreads: { orders: cell<readonly Spread[]>(known([])), change: async () => false },
    overTime: cell<readonly OverTime[]>(known([])),
    positions: cell<readonly Position[]>(known([trade()])),
    orders: cell<readonly Order[]>(known([])),
    who: cell<Who>(known({ as: 'person', name: 'ann', blocked: null })),
  };
  const some: Partial<Plug> = parts,
    plug = some as Plug;
  const box = document.createElement('div');
  const root = createRoot(box);
  function Card() {
    const walk = useAlone(plug, asks);
    return <>{`${aloneTitle(true, walk)}: ${words}${aloneBut(walk)}`}</>;
  }
  act(() => root.render(<Card />));
  return { ...parts, says: () => box.textContent, close: () => act(() => root.unmount()) };
}

it('never says "leave it alone" where the full check can’t tell, and says why', () => {
  const one = card();
  expect(one.says()).toBe(`No pending tasks: ${words}`);
  act(() => one.walkAway.set(leaving(PROGRAM)));
  expect(one.says()).toBe(`Before you leave: ${words} 1 program may trade this account.`);
  one.close();
});

it('says it where the full check says so, and listens no longer than for the answer', () => {
  const one = card();
  expect(one.walkAway.listeners()).toBe(1);
  act(() => one.walkAway.set(leaving(GO)));
  expect(one.says()).toBe(`No action pending: ${words}`);
  expect(one.walkAway.listeners()).toBe(0);
  // another price is no reason to ask, another stop is
  act(() => one.positions.set(known([trade({ profit: '2' })])));
  expect(one.walkAway.listeners()).toBe(0);
  one.walkAway.set(leaving());
  act(() => one.positions.set(known([trade({ stop: { trigger: '1400' } as Position['stop'] })])));
  expect([one.says(), one.walkAway.listeners()]).toEqual([`No pending tasks: ${words}`, 1]);
  one.close();
  expect(one.walkAway.listeners()).toBe(0);
});

it('looks again after a few minutes, so a program let in elsewhere ends the calm sentence', () => {
  const one = card();
  act(() => one.walkAway.set(leaving(GO)));
  one.walkAway.set(leaving(PROGRAM));
  expect(one.says()).toContain('No action pending');
  act(() => void vi.advanceTimersByTime(5 * 60_000));
  expect(one.says()).toContain('Before you leave');
  one.close();
});

// Catches: "I couldn’t read your fee on BTC" on Home for five minutes after the fee was read again (issue #22515).
it('asks again within seconds where a read was missing, and corrects itself', () => {
  const one = card();
  const UNREAD: Walk = { is: 'cant tell', words: 'I can’t tell', line: 'I couldn’t read your fee on ETH.', fix: null, soon: true };
  act(() => one.walkAway.set(leaving(UNREAD)));
  expect([one.says(), one.walkAway.listeners()]).toEqual([`Before you leave: ${words} ${UNREAD.line}`, 0]);
  // still unread: it goes on asking
  act(() => void vi.advanceTimersByTime(10_000));
  expect(one.says()).toContain(UNREAD.line);
  one.walkAway.set(leaving(GO));
  act(() => void vi.advanceTimersByTime(10_000));
  expect(one.says()).toBe(`No action pending: ${words}`);
  one.walkAway.set(leaving(PROGRAM));
  act(() => void vi.advanceTimersByTime(60_000));
  expect(one.says()).toContain('No action pending');
  one.close();
});

// Catches: "You can leave it alone" from before the connection went, still there without one, or back at once before anybody checked again.
it.each(['positions', 'orders'] as const)('takes the verdict back while %s are of before, and asks again once they are read', (which) => {
  const one = card(),
    put = {
      positions: (now: 'old' | 'known') => one.positions.set({ is: now, value: [trade()], at: 1 }),
      orders: (now: 'old' | 'known') => one.orders.set({ is: now, value: [], at: 1 }),
    }[which];
  act(() => one.walkAway.set(leaving(GO)));
  expect(one.says()).toContain('No action pending');
  act(() => put('old'));
  expect(one.says()).toBe(`No pending tasks: ${words}`);
  expect(one.walkAway.listeners()).toBe(0);
  // read again, and the full check hasn't answered yet: its last answer is of before too
  const last = leaving(GO);
  one.walkAway.set('value' in last ? { is: 'old', value: last.value, at: 1 } : last);
  act(() => put('known'));
  expect(one.says()).not.toContain('No action pending');
  act(() => one.walkAway.set(leaving(PROGRAM)));
  expect(one.says()).toContain('Before you leave');
  one.close();
});

it('asks nothing while the card has something else to say', () => {
  const one = card(false);
  expect(one.walkAway.listeners()).toBe(0);
  one.close();
});

// Catches a stale verdict when only a schedule changes, without a trade, a new order id or the five-minute timer.
it('asks again on loss and recovery of the spread list, and when a scheduled order appears', () => {
  const one = card();
  const list = one.spreads.orders;
  act(() => one.walkAway.set(leaving(GO)));
  one.walkAway.set(leaving(PROGRAM));
  act(() => list.set({ is: 'known', value: [], at: 2 }));
  expect(one.says()).toContain('No action pending');
  act(() => list.set({ is: 'unknown', why: 'Offline' }));
  expect(one.says()).toContain(PROGRAM.line);
  one.walkAway.set(leaving(GO));
  act(() => list.set(known([])));
  expect(one.says()).toContain('No action pending');
  one.walkAway.set(leaving(PROGRAM));
  act(() =>
    one.overTime.set(
      known([{ id: 's', market: 'ETH-PERP', size: '1', filled: '0', side: 'buy', closesOnly: false, startsAt: null, ends: null }]),
    ),
  );
  expect(one.says()).toContain(PROGRAM.line);
  one.close();
  expect([list.listeners(), one.overTime.listeners()]).toEqual([0, 0]);
});
