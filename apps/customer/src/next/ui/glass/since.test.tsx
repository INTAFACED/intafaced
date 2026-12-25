// @vitest-environment happy-dom
/** The card of the last 24 hours keeps the last day that was known, with its time, while the newest is read. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import type { Change, Holding, Known, Live, Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { useSince } from './since.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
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
const made = (coins: string): Change => ({
  from: '100',
  to: String(100 + Number(coins)),
  deposits: '0',
  withdrawals: '0',
  trading: '0',
  coins,
  funding: '0',
  fees: '0',
  by: [{ asset: 'BTC', where: 'trading', made: coins, exact: coins, had: '100' }],
});
const btc = partial<Holding>({ asset: 'BTC', where: 'trading', value: '104', sold: true });

// Catches: "Reading what changed…" in an empty card for as long as one list was slow, where the day of a minute ago was known (25 Dec 2026).
test('the last known day stands with its time until the newest is there, and never for the time somebody was away', () => {
  const change = cell<Change>({ is: 'loading' }),
    holdings = cell<readonly Holding[]>({ is: 'loading' }),
    away = cell({ is: 'known', value: null, at: 0 } as Known<never>),
    at = Date.now() - 5 * 60_000;
  const plug = partial<Plug>({
    change: () => change,
    changeSince: () => change,
    holdings,
    daily: partial<NonNullable<Plug['daily']>>({ away }),
    seen: partial<NonNullable<Plug['seen']>>({
      day: cell<Change>({ is: 'old', value: made('4'), at }),
      holdings: cell<readonly Holding[]>({ is: 'old', value: [btc], at }),
    }),
  });
  const Shown = () => {
    const { is, last } = useSince();
    return <>{is ? `${is.made} ${is.each.map((x) => x.name).join()} ${last ?? 'now'}` : 'none'}</>;
  };
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Shown />
      </HouseIs.Provider>,
    ),
  );
  expect(box.textContent).toMatch(/^4 BTC, part sold As of \d/);
  act(() => change.set({ is: 'unknown', why: 'It could not be read.' }));
  expect(box.textContent).toMatch(/^4 BTC, part sold As of \d/);
  act(() => change.set({ is: 'known', value: made('-1.5'), at: Date.now() }));
  expect(box.textContent).toBe('-1.5 BTC now');
  // what happened since they left was never seen before
  act(() => {
    change.set({ is: 'loading' });
    away.set({ is: 'known', value: { since: Date.now() - 9 * 3_600_000 }, at: 0 } as never);
  });
  expect(box.textContent).toBe('none');
  act(() => root.unmount());
});
