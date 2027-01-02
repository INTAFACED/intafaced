// @vitest-environment happy-dom
/** Who has the keyboard: a selected chart or the order. The real chart beside the real keys of the desk, with TEST figures. */
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import type { Candle, Market, Plug, Quote, Who } from '../../../plug';
import { Engine, Shell } from '../core';
import { DeskKeys } from '../DeskKeys';
import { HandsContext, type Hands } from '../parts';
import { MovingStop } from '../parts/StopKeys';
import { chartPart } from './Chart';
import { FIRST } from './first';

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: Date.now() });
const W = 900,
  H = 500,
  markets = ['BTC', 'SOL', 'ETH'].map((base) =>
    partial<Market>({ id: base + '-PERP', base, kind: 'perp', open: true, quote: 'USDC', priceStep: () => '1', sizeStep: '0.001' }),
  ),
  candles: Candle[] = Array.from({ length: 200 }, (_, i) => ({ t: i * 3_600_000, o: 100, h: 110, l: 90, c: 105, v: 1 }));
const ink = () =>
  new Proxy({} as Record<string | symbol, unknown>, {
    get: (_, name) =>
      name === 'measureText' ? (t: string) => ({ width: t.length * 7 }) : name === 'canvas' ? document.body : () => ({ addColorStop() {} }),
    set: () => true,
  });

const prepare = vi.fn(),
  review = vi.fn(),
  popup = vi.fn(),
  press = vi.fn(),
  choose = vi.fn();
let picks = false,
  root: Root,
  show: (id: string) => void;
type Shells = ComponentProps<typeof Shell.Provider>['value'];
const plug = partial<Plug>({
  mode: 'test',
  who: live<Who>({ as: 'person', name: 'TEST', blocked: null }),
  markets: live(markets),
  watchlist: Object.assign(live([]), { set() {} }),
  quotes: live({}),
  quote: () => live(partial<Quote>({ mark: '105', last: '105' })),
  candles: () => Object.assign(live<readonly Candle[]>(candles), { older: async () => false }) as never,
  book: () => live({ bids: [], asks: [] }) as never,
  positions: live([]),
  orders: live([]),
  fills: live([]),
  account: live(null) as never,
});
const draw = async (market = 'BTC-PERP') => {
  const shell = partial<Shells>({
    market,
    review,
    prepare,
    tell: vi.fn(),
    popup,
    go: vi.fn(),
    connected: true,
    settings: partial<Shells['settings']>({ volume: true, levels: true }),
  });
  const View = chartPart.view;
  show = vi.fn((id: string) => void draw(id));
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <HandsContext.Provider value={partial<Hands>({ held: live(null), press, picks: () => picks })}>
            <MovingStop>
              <View id="chart1" market={market} show={show} w={W} h={H} chosen={FIRST} choose={choose} />
              <div className="ticket" />
              <DeskKeys />
            </MovingStop>
          </HandsContext.Provider>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
};
const canvas = () => document.querySelector<HTMLCanvasElement>('canvas[role=application]')!,
  field = () => document.querySelector<HTMLInputElement>('.typed input'),
  key = (k: string, more: KeyboardEventInit = {}) =>
    act(
      async () =>
        void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more })),
    ),
  /** As a browser does it: a key that nobody took is written in the field. */
  type = async (words: string) => {
    for (const one of words) {
      const on = document.activeElement;
      await key(one);
      if (on instanceof HTMLInputElement)
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(on, on.value + one);
          on.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }
  },
  at = async (x: number, y: number) => {
    for (const what of ['pointerdown', 'pointerup'])
      await act(
        async () =>
          void canvas().dispatchEvent(
            Object.assign(new MouseEvent(what, { clientX: x, clientY: y, button: 0, bubbles: true }), {
              pointerId: 1,
              pointerType: 'mouse',
            }),
          ),
      );
  },
  untouched = () => {
    for (const one of [prepare, review, popup, press]) expect(one).not.toHaveBeenCalled();
  };

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      moveTo() {}
      lineTo() {}
      closePath() {}
    },
  );
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ink() as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, W, H));
  HTMLElement.prototype.setPointerCapture = () => {};
  for (const one of [prepare, review, popup, press, choose]) one.mockClear();
  picks = false;
  document.body.innerHTML = '<div class="summit"><div class="workArea" id="root"></div></div>';
  root = createRoot(document.getElementById('root')!);
  await draw();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const orderHasKeys = () => document.querySelector('.workArea')!.hasAttribute('data-order-keys');

// Catches: "15" typed on a chart that makes the order $5,000, "sol" that turns it short, and the key after them that reaches the order because the
// chart of another market stands there now.
test('what is typed on a selected chart is its interval or its market, and no key of it reaches the order', async () => {
  expect(orderHasKeys()).toBe(true);
  await act(async () => canvas().focus());
  expect(orderHasKeys()).toBe(false);
  await type('15');
  expect(field()!.value).toBe('15');
  await key('Enter');
  expect(choose).toHaveBeenCalledExactlyOnceWith({ ...FIRST, step: '15m' });
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(canvas());

  const before = canvas();
  await type('sol');
  expect(document.querySelector('.typed .lit')!.textContent).toContain('SOL');
  await key('Enter');
  expect(document.querySelector('.chart')!.getAttribute('data-market')).toBe('SOL-PERP');
  expect(canvas()).not.toBe(before);
  expect(document.activeElement).toBe(canvas());
  // The keyboard is still the chart's: an Enter too many, or the next digit, isn't the order's.
  await key('Enter');
  await type('5');
  await key('Escape');
  expect(field()).toBeNull();
  for (const one of ['S', 'B', 'f', '9']) {
    await key(one, { shiftKey: one < 'a' && one > '9' });
    await key('Escape');
  }
  expect(choose).toHaveBeenCalledOnce();
  untouched();

  // Escape on the chart itself gives the keys back to the order.
  await key('Escape');
  expect(document.activeElement).toBe(document.body);
  expect(orderHasKeys()).toBe(true);
  await key('s');
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ action: 'Sell at market', market: 'SOL-PERP' });
});

// Catches: a chart that was selected by a button of its bar and never gives the keys back, though the key guide says Esc does.
test('Escape gives the keys back to the order from every part of the chart', async () => {
  const button = [...document.querySelectorAll<HTMLButtonElement>('.intervals button')].find((b) => b.textContent === '4h')!;
  for (const one of [button, document.querySelector<HTMLElement>('.tools')!]) {
    await act(async () => one.focus());
    expect(orderHasKeys()).toBe(false);
    await key('s');
    expect(field()).not.toBeNull();
    await key('Escape');
    await act(async () => one.focus());
    await key('Escape');
    expect(document.activeElement).toBe(document.body);
    expect(orderHasKeys()).toBe(true);
  }
  untouched();
  await key('s');
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ action: 'Sell at market', market: 'BTC-PERP' });
});

// Catches: a chart that is only selected and changes the order's price, and a scale that no longer gives one.
test('a press among the candles picks the chart, and one on the price scale goes to the order', async () => {
  await at(300, 200);
  untouched();
  await at(W - 20, 200);
  expect(press).toHaveBeenCalledExactlyOnceWith('BTC-PERP', expect.stringMatching(/^\d+$/));
  // While the ticket waits for its stop, any press names it.
  picks = true;
  await at(300, 200);
  expect(press).toHaveBeenCalledTimes(2);
});
