// @vitest-environment happy-dom
/** The chart beside a form. What a line says there and what the form says are one figure, so they change in one picture. */
import { useState, type JSX } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Candle, Known, Live, Plug, Quote } from '../../plug.ts';
import type { Deal, DealOrder } from '../../plug/deal.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Candles } from './candles.tsx';
import { DealChart } from './deal-chart.tsx';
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

// Catches: a fresh close is squeezed under the chart's exit label until time has passed (#17674).
test.each([false, true])('the closing fill is clear of its label the instant it fills (narrow %s)', (narrow) => {
  const at = Date.UTC(2026, 11, 24, 12),
    openedAt = at - 3_600_000,
    d = partial<Deal>({
      market: 'BTC-PERP',
      openedAt,
      closedAt: at,
      entry: '100',
      exit: '110',
      // Several fills of the closing order, ending now.
      steps: [partial<DealOrder>({ what: 'order', did: 'closed', at: at - 360_000, last: at, price: '110', side: 'sell' })],
    }),
    bars = [{ t: openedAt, o: 100, h: 111, l: 99, c: 110, v: 1 }],
    plug = partial<Plug>({ candles: () => ({ ...live(bars), older: async () => false }) }),
    box = document.createElement('div'),
    root = createRoot(box),
    width = narrow ? 360 : 900;
  let frame: FrameRequestCallback | undefined;
  const fills: number[] = [],
    labels: number[] = [];
  vi.spyOn(Date, 'now').mockReturnValue(at);
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
    frame = f;
    return 1;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  const chart = new Proxy(pen, {
    get: (target, key) => {
      if (key === 'arc') return (x: number, _y: number, radius: number) => fills.push(x + radius);
      if (key === 'fillText')
        return (word: string, x: number) => {
          if (word === 'Out') labels.push(x - word.length * 6);
        };
      return Reflect.get(target, key);
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => chart as never);
  try {
    flushSync(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <DealChart d={d} m={null} narrow={narrow} />
        </HouseIs.Provider>,
      ),
    );
    box.querySelector('canvas')!.width = width;
    frame!(0);
    expect(fills).toHaveLength(1);
    expect(labels).toHaveLength(1);
    expect(fills[0]).toBeLessThan(labels[0]!);
  } finally {
    flushSync(() => root.unmount());
  }
});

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

// Catches: with 500 sells above the price only those in the picture were told, and a line of the others ran through the words at the top.
test('says how many orders wait in the picture and how many above it', () => {
  const plug = partial<Plug>({
      candles: () => ({ ...live<readonly Candle[]>([{ t: 0, o: 95, h: 100, l: 90, c: 95, v: 1 }]), older: async () => false }),
      quote: () => live(partial<Quote>({ mark: '95' })),
    }),
    lines = Array.from({ length: 500 }, (_, i) => ({
      id: `o${i}`,
      price: (96 + i / 10).toFixed(1),
      word: 'Sell 1',
      kind: 'sell' as const,
    })),
    box = document.createElement('div'),
    root = createRoot(box);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
    frame = f;
    return 1;
  });
  try {
    flushSync(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Candles market="BTC-PERP" m={null} span="1W" lines={lines} />
        </HouseIs.Provider>,
      ),
    );
    box.querySelector('canvas')!.width = 900;
    frame?.(0);
    const told = drawn.flatMap((w) => /^(↑ )?(\d+) sells$/.exec(w) ?? []).filter((w) => /^\d+$/.test(w ?? ''));
    expect(told).toHaveLength(2);
    expect(told.reduce((sum, w) => sum + Number(w), 0)).toBe(500);
  } finally {
    root.unmount();
  }
});
