// @vitest-environment happy-dom
/** The chart beside a form. What a line says there and what the form says are one figure, so they change in one picture. */
import { useState, type JSX } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Candle, Known, Live, Plug, Quote } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Candles } from './candles.tsx';
import { LinesAt, useShown, type Shown } from './stage-lines.ts';

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
let drawn: string[] = [];
const pen = new Proxy({} as Record<string, unknown>, {
  get: (_, name) =>
    name === 'clearRect'
      ? () => void (drawn = [])
      : name === 'fillText'
        ? (word: string) => void drawn.push(word)
        : name === 'measureText'
          ? (word: string) => ({ width: word.length * 6 })
          : name === 'createLinearGradient'
            ? () => ({ addColorStop: () => {} })
            : () => {},
  set: () => true,
});
beforeEach(() => {
  drawn = [];
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => pen as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Form({ makes }: { makes: string }): JSX.Element {
  useShown({ lines: [{ id: 'new:one', price: '50661', word: `Stop ${makes} from now`, kind: 'stop', bright: true }] });
  return <p>{makes}</p>;
}
function Both({ makes }: { makes: string }): JSX.Element {
  const [shown, show] = useState<Shown | null>(null);
  return (
    <>
      <Candles market="BTC-PERP" m={null} span="1W" lines={shown?.lines ?? []} />
      <LinesAt.Provider value={show}>
        <Form makes={makes} />
      </LinesAt.Provider>
    </>
  );
}

// Catches: "Stop −$646.33 from now" on the chart beside "−$661.88" in the form, one of the price before and one of the price of now (25 Dec 2026).
test('the chart says what the form says, in the same picture', () => {
  const candles = Array.from({ length: 200 }, (_, i): Candle => ({ t: i * 3_600_000, o: 49_700, h: 49_900, l: 49_500, c: 49_750, v: 1 })),
    plug = partial<Plug>({
      candles: () => ({ ...live<readonly Candle[]>(candles), older: () => Promise.resolve(false) }),
      quote: () => live(partial<Quote>({ mark: '49750' })),
    }),
    box = document.createElement('div'),
    root = createRoot(box),
    draw = (makes: string): void =>
      flushSync(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <Both makes={makes} />
          </HouseIs.Provider>,
        ),
      );
  draw('−$646.33');
  draw('−$646.33');
  expect(drawn.join(' ')).toContain('−$646.33');
  // nothing waits here for the next frame: there is none
  draw('−$661.88');
  expect(box.textContent).toBe('−$661.88');
  expect(drawn.join(' ')).toContain('−$661.88');
  expect(drawn.join(' ')).not.toContain('−$646.33');
  flushSync(() => root.unmount());
});
