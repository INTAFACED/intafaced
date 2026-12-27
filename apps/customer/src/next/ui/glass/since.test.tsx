// @vitest-environment happy-dom
/** The card of the last 24 hours keeps the last day that was known, with its time, while the newest is read. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import type { Change, Holding, Known, Live, Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { became, useSince } from './since.ts';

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

// Catches: a correct daily total listed the wallet's coins under the copy (#17994) when no individual gains were available.
test('the copy names only its own coins while the daily change is known as one sum', () => {
  const day: Change = { from: '100', to: '104', deposits: '0', withdrawals: '0', trading: '0', coins: '4', funding: '0', fees: '0' };
  const wallet = partial<Holding>({ asset: 'ETH', where: 'wallet', value: '500', aside: true });
  const change = cell<Change>({ is: 'known', value: day, at: 0 });
  const plug = partial<Plug>({
    change: () => change,
    holdings: cell<readonly Holding[]>({ is: 'known', value: [wallet, btc], at: 0 }),
  });
  expect(became(plug, '1D', null)).toMatchObject({ coins: '4', unread: [{ asset: 'BTC' }] });
});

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
  let until = 0;
  const Shown = () => {
    const { is, last, came } = useSince();
    until = came;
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
  // Catches: a trade of two minutes ago in the sum of the last 24 hours and missing under it until the page was loaded again (beta, 27 Dec 2026).
  expect(until).toBeGreaterThan(Date.now());
  // what happened since they left was never seen before
  act(() => {
    change.set({ is: 'loading' });
    away.set({ is: 'known', value: { since: Date.now() - 9 * 3_600_000 }, at: 0 } as never);
  });
  expect(box.textContent).toBe('none');
  expect(until).toBeLessThanOrEqual(Date.now());
  act(() => root.unmount());
});
