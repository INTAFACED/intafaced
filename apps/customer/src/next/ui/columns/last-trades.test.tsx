// @vitest-environment happy-dom
/** The trades of the last visit stand until the newest are read. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import type { Known, Live, Plug, Position } from '../../plug.ts';
import { HouseIs, type House } from './kit.tsx';
import { useLastTrades } from './last-trades.ts';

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
const trade = (market: string, value: string): Position => partial<Position>({ market, value });

// Catches: "Reading your trades…" in an empty card after a reload, while what was open a moment ago was known (25 Dec 2026).
test('they stand with their time while the newest can’t be read, the largest first, and go with the first answer', () => {
  const at = Date.now() - 5 * 60_000,
    positions = cell<readonly Position[]>({ is: 'loading' }),
    seen = cell<readonly Position[]>({ is: 'old', value: [trade('SOL-PERP', '50'), trade('BTC-PERP', '900')], at });
  const plug = partial<Plug>({ positions, seen: partial<NonNullable<Plug['seen']>>({ positions: seen }) });
  const Shown = () => {
    const last = useLastTrades();
    return <>{last ? `${last.all.map((p) => p.market).join()} ${last.from}` : 'none'}</>;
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
  expect(box.textContent).toMatch(/^BTC-PERP,SOL-PERP As of \d/);
  act(() => positions.set({ is: 'unknown', why: 'It could not be read.' }));
  expect(box.textContent).toMatch(/^BTC-PERP,SOL-PERP As of \d/);
  act(() => positions.set({ is: 'known', value: [], at: Date.now() }));
  expect(box.textContent).toBe('none');
  act(() => root.unmount());
});
