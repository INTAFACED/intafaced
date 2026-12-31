// @vitest-environment happy-dom
/** Rows that stay where they are while what stands over them is read again. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Plug, Position } from '../../plug.ts';
import { Holds, useExpected } from './holds.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
/** What stays on the device between two visits. */
let device: Map<string, unknown>;
let wide = 393,
  high = 240;
function plugOf(positions: Known<readonly Position[]>): Plug {
  return partial<Plug>({
    positions: { read: () => positions, watch: () => () => undefined },
    kept: <T,>(name: string, first: T): Live<T> & { set(next: T): void } => {
      let now: Known<T> = { is: 'known', value: device.has(name) ? (device.get(name) as T) : first, at: 0 };
      const tells = new Set<() => void>();
      return {
        read: () => now,
        watch: (tell) => (tells.add(tell), () => tells.delete(tell)),
        set(next) {
          device.set(name, next);
          now = { is: 'known', value: next, at: 0 };
          tells.forEach((tell) => tell());
        },
      };
    },
  });
}
/** One visit: how high the card was while it was read, and whether trades were expected in it. */
function visit(plug: Plug, waits: boolean): { least: string; expected: boolean } {
  let expected = false;
  const Card = () => {
    expected = useExpected();
    return (
      <section>
        <Holds name="warning" waits={waits} />
      </section>
    );
  };
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Card />
      </HouseIs.Provider>,
    ),
  );
  act(() => vi.advanceTimersByTime(2_000));
  const least = box.querySelector('section')!.style.minHeight;
  act(() => root.unmount());
  return { least, expected };
}
const some: Known<readonly Position[]> = { is: 'known', value: [partial<Position>({ market: 'BTC-PERP' })], at: 0 },
  none: Known<readonly Position[]> = { is: 'known', value: [], at: 0 },
  loading: Known<readonly Position[]> = { is: 'loading' };
beforeEach(() => {
  device = new Map();
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => wide);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => high);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  wide = 393;
  high = 240;
});

it('gives a card that is still being read the height it had at the last visit, on a screen of the same width', () => {
  expect(visit(plugOf(loading), true).least).toBe('');
  visit(plugOf(some), false);
  high = 60;
  expect(visit(plugOf(loading), true).least).toBe('240px');
  // the low card that waits is never what is remembered
  expect(visit(plugOf(loading), true).least).toBe('240px');
  wide = 430;
  expect(visit(plugOf(loading), true).least).toBe('');
});
it('keeps a place for the trades only where some were open, and only until they are read', () => {
  expect(visit(plugOf(loading), true).expected).toBe(false);
  expect(visit(plugOf(some), false).expected).toBe(false);
  expect(visit(plugOf(loading), true).expected).toBe(true);
  visit(plugOf(none), false);
  expect(visit(plugOf(loading), true).expected).toBe(false);
});
