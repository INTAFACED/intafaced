// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug, Quote } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { PhoneCandles } from './candles.tsx';
import { takes, type Seen } from './finger.tsx';

// Catches: dragging by one printed price moved the other, or did nothing when the label moved aside (#17668, #17672).
it('the touch area follows the price being set, including a price drawn at the chart edge', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.createElement('div'),
    root = createRoot(box);
  const prices = new Map<string, number>();
  const ink = new Proxy(
    {
      measureText: (s: string) => ({ width: s.length * 6 }),
      fillText: (s: string, _x: number, y: number) => prices.set(s, y),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  const live = <T,>(value: T) => still({ is: 'known', value, at: 1 });
  const plug: Partial<Plug> = {
    candles: () => ({ ...live([{ t: 1, o: 99, h: 110, l: 90, c: 100, v: 1 }]), older: async () => false }),
    quote: () => live({ mark: '100' } as Quote),
  };
  const stop = { kind: 'new', price: '25', word: 'Stop' } as const,
    limit = { kind: 'new', price: '95', word: 'Buy here' } as const;
  try {
    const draw = (first: boolean) => {
      act(() =>
        root.render(
          <HouseIs.Provider value={{ plug: plug as Plug } as House}>
            <PhoneCandles market="ETH-PERP" m={null} span="1D" marks={first ? [stop, limit] : [limit, stop]} grip height={220} />
          </HouseIs.Provider>,
        ),
      );
      const canvas = box.querySelector('canvas')! as HTMLCanvasElement & { seen: Seen };
      Object.defineProperties(canvas, {
        clientWidth: { value: 390, configurable: true },
        clientHeight: { value: 220, configurable: true },
        getContext: { value: () => ink, configurable: true },
      });
      canvas.width = 390;
      prices.clear();
      act(() => void vi.advanceTimersByTime(32));
      return canvas.seen;
    };
    for (const first of [true, false]) {
      const s = draw(first);
      expect(s.grip).not.toBeNull();
      const active = first ? '25.00' : '95.00',
        other = first ? '95.00' : '25.00';
      // An absent label would otherwise pass the negative hit test with an undefined coordinate.
      expect(prices.has(other)).toBe(true);
      const y = prices.get(active)!;
      expect(y).toBeGreaterThanOrEqual(s.grip!.top);
      expect(y).toBeLessThanOrEqual(s.grip!.bottom);
      const line = s.bottom - ((Number(active) - s.lo) * (s.bottom - s.top)) / (s.hi - s.lo);
      expect(takes({ x: 365, y }, line, s.grip)).toBe(line);
      expect(takes({ x: 365, y: prices.get(other)! }, line, s.grip)).toBeNull();
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

// Catches: a low chart has room for a few prices, and said "5 sells" where 500 wait.
it('says of how many orders it shows the nearest', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.createElement('div'),
    root = createRoot(box),
    said: string[] = [],
    ink = new Proxy(
      { measureText: (s: string) => ({ width: s.length * 6 }), fillText: (s: string) => void said.push(s) },
      { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
    ),
    live = <T,>(value: T) => still({ is: 'known', value, at: 1 }),
    plug: Partial<Plug> = {
      candles: () => ({ ...live([{ t: 1, o: 99, h: 110, l: 90, c: 100, v: 1 }]), older: async () => false }),
      quote: () => live({ mark: '100' } as Quote),
    },
    draw = (many: number): string[] => {
      const marks = Array.from({ length: many }, (_, i) => ({ kind: 'sell', price: (101 + i / 10).toFixed(1), word: 'Sell 1' }) as const);
      act(() =>
        root.render(
          <HouseIs.Provider value={{ plug: plug as Plug } as House}>
            <PhoneCandles market="ETH-PERP" m={null} span="1D" marks={marks} height={220} />
          </HouseIs.Provider>,
        ),
      );
      const canvas = box.querySelector('canvas')!;
      Object.defineProperties(canvas, {
        clientWidth: { value: 390, configurable: true },
        clientHeight: { value: 220, configurable: true },
        getContext: { value: () => ink, configurable: true },
      });
      canvas.width = 390;
      said.length = 0;
      act(() => void vi.advanceTimersByTime(32));
      return said.filter((s) => /sells/.test(s));
    };
  try {
    expect(draw(3)).toEqual(['3 sells']);
    expect(draw(500)).toEqual([expect.stringMatching(/^\d of 500 sells$/)]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
