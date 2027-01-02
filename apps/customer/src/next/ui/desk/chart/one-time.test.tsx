// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { Picked } from './Drawn.tsx';
import { Slot } from './slot.ts';
import { shared, Stage, type Ears, type Setup } from './stage.ts';

const partial = <T,>(fields: Partial<T>): T => fields as T;
const at = Date.UTC(2026, 11, 20),
  MINUTE = 60_000;
const still = <T,>(value: T): Live<T> => ({ read: (): Known<T> => ({ is: 'known', value, at }), watch: () => () => {} });
/** The price, and who hears of a new one. */
const price = { mark: '12', ears: new Set<() => void>() };
const candles = (n: number, apart: number): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ t: at + i * apart, o: 10 + i, h: 11 + i, l: 9 + i, c: 10 + i, v: 1 }));

function canvas(): HTMLCanvasElement {
  const c = document.createElement('canvas'),
    does = Object.fromEntries(
      'save restore scale setTransform clearRect fillRect strokeRect beginPath closePath moveTo lineTo arc roundRect rect clip fill stroke fillText setLineDash'
        .split(' ')
        .map((name) => [name, vi.fn()]),
    );
  vi.spyOn(c, 'getContext').mockReturnValue(
    partial<CanvasRenderingContext2D>({
      canvas: c,
      ...does,
      measureText: (s: string) => partial<TextMetrics>({ width: s.length * 7 }),
      createLinearGradient: () => partial<CanvasGradient>({ addColorStop: vi.fn() }),
    }),
  );
  return c;
}
function chart(base: string, iv: Setup['iv'], list: Candle[]) {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 640 });
  Object.defineProperty(host, 'clientHeight', { value: 320 });
  const sheets = [canvas(), canvas(), canvas()];
  host.append(...sheets);
  const plug = partial<Plug>({
    candles: () => Object.assign(still<readonly Candle[]>(list), { older: async () => false }),
    quote: () => ({
      read: (): Known<Quote> => ({ is: 'known', value: partial<Quote>({ mark: price.mark }), at }),
      watch: (news) => {
        price.ears.add(news);
        return () => void price.ears.delete(news);
      },
    }),
    book: () => still({ bids: [], asks: [], spread: '0', mid: '20' }),
    positions: still([]),
    orders: still([]),
    fills: still([]),
  });
  const stage = new Stage(
    host,
    sheets,
    plug,
    partial<Market>({ id: base + '-PERP', base, priceStep: () => '0.01', sizeStep: '0.001' }),
    { iv, style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] },
    partial<Ears>({ hands: partial<Hands>({ held: still(null) }), still: true }),
  );
  stage.showReady();
  return { stage, over: sheets[2]!.getContext('2d')! };
}
const walked = (key: string) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false });
let clock = 0;
const turn = (...all: { stage: Stage }[]) => {
  clock += 16;
  for (const { stage } of all) stage.frame(performance.now() + clock);
};
beforeEach(() => {
  vi.stubGlobal(
    'Path2D',
    class {
      rect(): void {}
      moveTo(): void {}
      lineTo(): void {}
      closePath(): void {}
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Catches: the crosshair stopping at the charts of its own market. Another market draws the time and reads its own candle there, and never a price
// that isn't its own.
it('shows the time under the pointer on a chart of another market, by the candle that holds it', () => {
  const btc = chart('BTC', '5m', candles(40, 5 * MINUTE)),
    eth = chart('ETH', '1h', candles(4, 60 * MINUTE));
  try {
    turn(btc, eth);
    expect(eth.stage.reading.read().place).toBe(3);
    // To the newest candle, then back to 01:50, which the second hour holds.
    for (let i = 0; i < 18; i++) {
      btc.stage.key(walked('ArrowLeft'));
      turn(btc);
    }
    expect(shared.read()?.t).toBe(at + 110 * MINUTE);
    vi.mocked(eth.over.fillText).mockClear();
    vi.mocked(eth.over.lineTo).mockClear();
    turn(eth);
    expect(eth.stage.reading.read().place).toBe(1);
    expect(eth.over.lineTo).toHaveBeenCalled();
    expect(eth.over.fillText).not.toHaveBeenCalled();
    // A new price inside the picture paints the last candle alone, and the figures stay at the pointer's time.
    price.mark = '12.5';
    for (const news of price.ears) news();
    turn(eth);
    expect(eth.stage.reading.read().place).toBe(1);
    btc.stage.key(walked('Escape'));
    turn(btc, eth);
    expect(eth.stage.reading.read().place).toBe(3);
  } finally {
    btc.stage.end();
    eth.stage.end();
  }
});

// Catches: the toolbar of a picked line lying on the candle's high, low and close.
it('puts the toolbar of a picked line below the figures of the candle and the names of the chart', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(20);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(36);
  const host = document.createElement('div'),
    root = createRoot(host),
    end = { t: at, p: 1 };
  act(() =>
    root.render(
      <div>
        <div className="legend" />
        <Picked
          stage={partial<Stage>({ picked: new Slot<string | null>('a') })}
          drawings={[{ id: 'a', shape: 'line', at: [end, end] }]}
          write={() => {}}
        />
      </div>,
    ),
  );
  expect(host.querySelector<HTMLElement>('.picked')!.style.top).toBe('60px');
  act(() => root.unmount());
});
