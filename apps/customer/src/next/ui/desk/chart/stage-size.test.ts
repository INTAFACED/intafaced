// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { openSize, pageSize } from '../../../base/size.ts';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { Stage, type Ears } from './stage.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
/** A sheet that takes every stroke and remembers none. */
const sheet = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  const ink: unknown = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'canvas'
          ? canvas
          : name === 'measureText'
            ? (text: string) => ({ width: text.length * 7 })
            : () => ({ addColorStop: () => {} }),
      set: () => true,
    },
  );
  vi.spyOn(canvas, 'getContext').mockReturnValue(ink as CanvasRenderingContext2D);
  return canvas;
};
afterEach(() => vi.unstubAllGlobals());

/** A chart in `host`. */
function stands(host: HTMLElement) {
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      moveTo() {}
      lineTo() {}
      closePath() {}
    },
  );
  const sheets = [sheet(), sheet(), sheet()] as const;
  const candles: readonly Candle[] = [{ t: 0, o: 100, h: 105, l: 98, c: 102, v: 10 }];
  const stage = new Stage(
    host,
    sheets,
    partial<Plug>({
      candles: () => Object.assign(live(candles), { older: () => Promise.resolve(false) }) as never,
      quote: () => live(partial<Quote>({ mark: '102', last: '102' })),
      book: () => live({ bids: [], asks: [] }) as never,
      positions: live([]),
      orders: live([]),
      fills: live([]),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '1', sizeStep: '0.1' }),
    { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] },
    partial<Ears>({ hands: partial<Hands>({ held: live(null) }), still: true }),
  );
  return { stage, sheets };
}

// Catches: another desk is opened, and the chart keeps the width it had on the desk before: half its box empty, or its prices cut off.
it('is as wide as its box once the box has glided to its place', () => {
  const box = document.createElement('div'),
    host = document.createElement('div');
  box.className = 'box';
  box.append(host);
  // The box is 750 wide already. The browser still shows it squeezed to the 471 it had, on its way.
  let shown = 471,
    way: Animation[] = [partial<Animation>({})];
  box.getAnimations = () => way;
  Object.defineProperties(host, { clientWidth: { value: 750 }, clientHeight: { value: 500 } });
  host.getBoundingClientRect = () => new DOMRect(200, 60, shown, 500);
  const { stage, sheets } = stands(host);
  try {
    expect(stage.frame(16)).toBe(true);
    expect(sheets.map((s) => s.width)).toEqual([750, 750, 750]);
    // It stands, and nobody says so. Its real size is not a whole number.
    way = [];
    shown = 749.4;
    stage.frame(200);
    expect(sheets.map((s) => s.width)).toEqual([749, 749, 749]);
  } finally {
    stage.end();
  }
});

// Catches: a desk with new charts is built inside the window of the first visit, and every one of them keeps the small width it was shown at: its prices cut off.
it('has the width of its own box while the whole desk is shown smaller, and is measured anew once that stands', async () => {
  const desk = document.createElement('div'),
    host = document.createElement('div');
  desk.className = 'summit in-around';
  desk.append(host);
  let shown = 455,
    way: Animation[] = [];
  desk.getAnimations = () => way;
  Object.defineProperties(host, { clientWidth: { value: 750 }, clientHeight: { value: 500 } });
  host.getBoundingClientRect = () => new DOMRect(200, 60, shown, 500);
  const { stage, sheets } = stands(host),
    widths = () => sheets.map((s) => s.width);
  try {
    stage.frame(16);
    expect(widths()).toEqual([750, 750, 750]);
    // It grows into the page.
    desk.className = 'summit';
    way = [partial<Animation>({})];
    shown = 600;
    stage.frame(200);
    expect(widths()).toEqual([750, 750, 750]);
    // It stands, and nobody says so.
    way = [];
    shown = 749.4;
    await vi.waitFor(() => expect(widths()).toEqual([749, 749, 749]));
  } finally {
    stage.end();
  }
});

// Catches: the page capturing the chart's zoom keys before the focused canvas hears them.
it('zooms only the focused chart and returns the keys to the page on blur', () => {
  const host = document.body.appendChild(document.createElement('div')),
    end = openSize('chart-test', { sharp: 1, plain: 1 }),
    { stage, sheets } = stands(host),
    canvas = sheets[2],
    zoom = vi.spyOn(stage, 'zoom'),
    press = (key: string, extra: KeyboardEventInit = {}) =>
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
  Object.defineProperties(host, { clientWidth: { value: 750 }, clientHeight: { value: 500 } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, 750, 500);
  host.append(...sheets);
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-roledescription', 'chart');
  canvas.addEventListener('keydown', (e) => {
    if (stage.key(e)) e.preventDefault();
  });
  try {
    stage.frame(16);
    canvas.focus();
    expect(document.activeElement).toBe(canvas);
    for (const key of ['=', '+', '-']) expect(press(key)).toBe(false);
    expect(press('=', { ctrlKey: true })).toBe(true);
    expect(press('-', { metaKey: true })).toBe(true);
    expect(zoom.mock.calls).toEqual([[1.25], [1.25], [0.8]]);
    expect(pageSize.read()).toBe(1);
    canvas.blur();
    press('-');
    expect(pageSize.read()).toBe(0.98);
    press('=');
    expect(pageSize.read()).toBe(1);
    expect(zoom).toHaveBeenCalledTimes(3);
  } finally {
    stage.end();
    pageSize.step(0);
    end();
    host.remove();
  }
});

// Catches: an old trade is played back, the chart holds no candle that far back yet, and nothing at all is drawn until it does.
it('draws on while the candles of an old trade are still coming', () => {
  const host = document.createElement('div');
  Object.defineProperties(host, { clientWidth: { value: 750 }, clientHeight: { value: 500 } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, 750, 500);
  const { stage } = stands(host);
  try {
    stage.frame(16);
    for (const profile of ['screen', 'days', undefined] as const) {
      stage.change({ iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [], profile });
      stage.show(-4_000 * 3_600_000, -3_990 * 3_600_000);
      stage.frame(200);
      expect(stage.traded.newest.read()).toBe(null);
    }
  } finally {
    stage.end();
  }
});
