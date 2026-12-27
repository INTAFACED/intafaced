// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { Stage, type Ears, type Setup } from './stage.ts';

const partial = <T>(fields: Partial<T>): T => fields as T;

class StubPath2D {
  rect(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
}

function fakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  return partial<CanvasRenderingContext2D>({
    canvas,
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    setLineDash: vi.fn(),
    measureText: (s: string) => partial<TextMetrics>({ width: s.length * 7 }),
    createLinearGradient: () => partial<CanvasGradient>({ addColorStop: vi.fn() }),
  });
}

function makeLive<T>(initial: Known<T>): Live<T> & { set(next: Known<T>): void; listeners(): number } {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    read: () => value,
    watch(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    set(next) {
      value = next;
      for (const fn of subs) fn();
    },
    listeners: () => subs.size,
  };
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const ctx = fakeContext(c);
  vi.spyOn(c, 'getContext').mockReturnValue(ctx);
  return c;
}

function makeHost(): HTMLDivElement {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 640, configurable: true });
  Object.defineProperty(host, 'clientHeight', { value: 320, configurable: true });
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 640,
    bottom: 320,
    width: 640,
    height: 320,
    toJSON: () => ({}),
  });
  return host;
}

describe('Stage pause/resume lifecycle', () => {
  beforeEach(() => {
    vi.stubGlobal('Path2D', StubPath2D);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('replaces pre-pause candles on resume even without a change() call when the new Feed has whole === 1', () => {
    const host = makeHost();
    const hour = 3_600_000;
    const baseT = Date.UTC(2026, 11, 20, 0, 0, 0);
    const oldCandles: Candle[] = [
      { t: baseT, o: 100, h: 105, l: 98, c: 102, v: 10 },
      { t: baseT + hour, o: 102, h: 106, l: 101, c: 104, v: 12 },
    ];
    const newCandles: Candle[] = [
      { t: baseT + hour, o: 102, h: 106, l: 101, c: 104, v: 12 },
      { t: baseT + 2 * hour, o: 104, h: 112, l: 103, c: 110, v: 20 },
      { t: baseT + 3 * hour, o: 110, h: 125, l: 109, c: 123, v: 30 },
    ];

    const candlesLive = makeLive<readonly Candle[]>({ is: 'known', value: oldCandles, at: baseT + hour });
    const quoteLive = makeLive<Quote>({
      is: 'known',
      value: partial<Quote>({ mark: '104', last: '104', change24h: '0' }),
      at: baseT + hour,
    });
    const positionsLive = makeLive({ is: 'known', value: [], at: baseT + hour });
    const ordersLive = makeLive({ is: 'known', value: [], at: baseT + hour });
    const fillsLive = makeLive({ is: 'known', value: [], at: baseT + hour });
    const heldLive = makeLive({ is: 'known', value: null, at: baseT + hour });
    const bookLive = makeLive({ is: 'known', value: { bids: [], asks: [], spread: '0', mid: '104' }, at: baseT + hour });

    const plug = partial<Plug>({
      candles: () => Object.assign(candlesLive, { older: async () => false }),
      quote: () => quoteLive,
      book: () => bookLive,
      positions: positionsLive,
      orders: ordersLive,
      fills: fillsLive,
      who: makeLive({ is: 'known', value: { as: 'visitor', name: '', blocked: 'Sign in to trade.' }, at: baseT }),
    });

    const market = partial<Market>({
      id: 'ETH-PERP',
      base: 'ETH',
      quote: 'USDC',
      priceStep: () => '0.01',
      sizeStep: '0.001',
    });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const ears: Ears = {
      hands: partial<Hands>({ held: heldLive, press: vi.fn() }),
      say: vi.fn(),
      menu: vi.fn(),
      drawn: vi.fn(),
      tool: vi.fn(),
      write: vi.fn(),
      beside: () => true,
      still: true,
    };

    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()] as const;
    const stage = new Stage(host, sheets, plug, market, setup, ears);
    try {
      stage.frame(100);
      expect(stage.reading.read().candle?.c).toBe(104);
      expect(candlesLive.listeners()).toBe(1);
      expect(quoteLive.listeners()).toBe(1);

      // Pause while hidden in <Activity>: all live subscriptions must detach.
      stage.pause();
      expect(candlesLive.listeners()).toBe(0);
      expect(quoteLive.listeners()).toBe(0);
      expect(bookLive.listeners()).toBe(0);
      expect(positionsLive.listeners()).toBe(0);
      expect(ordersLive.listeners()).toBe(0);
      expect(fillsLive.listeners()).toBe(0);

      // Candles advance while hidden (new Feed on resume will also start with whole === 1).
      candlesLive.set({ is: 'known', value: newCandles, at: baseT + 3 * hour });
      quoteLive.set({ is: 'known', value: partial<Quote>({ mark: '123', last: '123', change24h: '0' }), at: baseT + 3 * hour });

      // Deferred side-chart resume WITHOUT calling change(): must adopt the new candle array immediately.
      stage.resume();
      stage.frame(200);
      expect(stage.reading.read().candle?.c).toBe(123);
      expect(stage.reading.read().candle?.t).toBe(baseT + 3 * hour);
      expect(candlesLive.listeners()).toBe(1);
    } finally {
      stage.end();
    }
  });

  // Catches: a desk that never rests, because each new price kept every chart drawing for 0.7 s for a glow that nobody could see (#19078).
  it('shows a new price in the next frame and rests once the candle stands there', () => {
    const at = Date.UTC(2026, 11, 20);
    const said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const quoted = (mark: string) => said(partial<Quote>({ mark, last: mark, change24h: '0' }));
    const quote = makeLive<Quote>(quoted('104'));
    const candles = makeLive<readonly Candle[]>(said([{ t: at, o: 100, h: 110, l: 98, c: 104, v: 10 }]));
    const plug = partial<Plug>({
      candles: () => Object.assign(candles, { older: async () => false }),
      quote: () => quote,
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '104' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
      who: makeLive(said({ as: 'visitor', name: '', blocked: 'Sign in to trade.' })),
    });
    const market = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', priceStep: () => '0.01', sizeStep: '0.001' });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const does = { say: vi.fn(), menu: vi.fn(), drawn: vi.fn(), tool: vi.fn(), write: vi.fn() };
    const ears: Ears = { hands: partial<Hands>({ held: makeLive(said(null)), press: vi.fn() }), ...does, still: false };
    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()] as const;
    const stage = new Stage(makeHost(), sheets, plug, market, setup, ears);
    try {
      let now = 100;
      const untilRest = (): number => {
        const from = now;
        while (stage.frame((now += 16)) && now - from < 5_000);
        return now - from;
      };
      untilRest();
      const live = sheets[1].getContext('2d')!;
      vi.mocked(live.fillText).mockClear();
      quote.set(quoted('104.5'));
      stage.frame((now += 16));
      expect(vi.mocked(live.fillText).mock.calls.map(([words]) => words)).toContain('104.50');
      expect(untilRest()).toBeLessThan(400);
    } finally {
      stage.end();
    }
  });

  it('clears pending stop-move confirmation state on pause so no phantom mark lingers after resume', () => {
    const host = makeHost();
    const baseT = Date.UTC(2026, 11, 20, 0, 0, 0);
    const candlesLive = makeLive<readonly Candle[]>({
      is: 'known',
      value: [{ t: baseT, o: 100, h: 105, l: 98, c: 102, v: 10 }],
      at: baseT,
    });
    const quoteLive = makeLive<Quote>({ is: 'known', value: partial<Quote>({ mark: '102', last: '102', change24h: '0' }), at: baseT });
    const plug = partial<Plug>({
      candles: () => Object.assign(candlesLive, { older: async () => false }),
      quote: () => quoteLive,
      book: () => makeLive({ is: 'known', value: { bids: [], asks: [], spread: '0', mid: '102' }, at: baseT }),
      positions: makeLive({ is: 'known', value: [], at: baseT }),
      orders: makeLive({ is: 'known', value: [], at: baseT }),
      fills: makeLive({ is: 'known', value: [], at: baseT }),
      who: makeLive({ is: 'known', value: { as: 'visitor', name: '', blocked: 'Sign in to trade.' }, at: baseT }),
    });
    const market = partial<Market>({
      id: 'ETH-PERP',
      base: 'ETH',
      quote: 'USDC',
      priceStep: () => '0.01',
      sizeStep: '0.001',
    });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const ears: Ears = {
      hands: partial<Hands>({ held: makeLive({ is: 'known', value: null, at: baseT }), press: vi.fn() }),
      say: vi.fn(),
      menu: vi.fn(),
      drawn: vi.fn(),
      tool: vi.fn(),
      write: vi.fn(),
      still: true,
    };
    const stage = new Stage(host, [makeCanvas(), makeCanvas(), makeCanvas()] as const, plug, market, setup, ears);
    try {
      Reflect.set(stage, 'asked', { mark: { key: 'stop', kind: 'stop', value: '95' }, to: '94', as: 'stop' });
      stage.answered(true);
      stage.pause();
      expect(Reflect.get(stage, 'asked')).toBeNull();
    } finally {
      stage.end();
    }
  });
});
