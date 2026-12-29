// @vitest-environment happy-dom
/** The heatmap says only what is known, and a press shows a market. TEST figures. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import type { Known, Market, Plug, Position, Quote } from '../../../plug';
import { Engine } from '../core';
import { Heatmap, type HeatmapChosen } from './Heatmap';
import { laidOut, lettersFor, type Seat, wide } from './heatmap-sums';

const partial = <T>(some: Partial<T>): T => some as T;
const known = <T>(value: T) => still<T>({ is: 'known', value, at: 0 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const market = (base: string, group: Market['group'] = 'crypto') =>
  partial<Market>({ id: `${base}-PERP`, base, name: null, kind: 'perp', group, open: true, priceStep: () => '0.01' });
const quote = (change24h: string | null, volume24h: string) =>
  partial<Quote>({ mark: '100', change24h, volume24h, openInterest: null, funding: null });
let host: HTMLElement, root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const box = { id: 'one', w: 700, h: 354, choose: () => {} };
const draw = (chosen: HeatmapChosen, show: (id: string) => void = () => {}) => {
  const plug = partial<Plug>({
    markets: known([market('BTC'), market('ETH'), market('SOL'), market('NVDA', 'stock'), market('DUST')]),
    quotes: known({
      'BTC-PERP': quote('0.02', '4000000000'),
      'ETH-PERP': quote('-0.03', '1000000000'),
      'SOL-PERP': quote(null, '500000000'),
      'NVDA-PERP': quote('0', '300000000'),
      'DUST-PERP': quote('0.9', '20'),
    }),
    positions: known<readonly Position[]>([]),
    watchlist: { ...known<readonly string[]>([]), set: () => {} },
  });
  act(() =>
    root.render(createElement(Engine.Provider, { value: plug }, createElement(Heatmap, { ...box, market: 'ETH-PERP', show, chosen }))),
  );
};
const cell = (base: string) => host.querySelector<HTMLButtonElement>(`[data-market="${base}-PERP"]`)!;

// Catches: a market whose move isn't known counted as flat or shown as 0 %, and one that hardly trades named as the best.
test('counts are of known, liquid markets only', () => {
  draw({});
  const strip = host.querySelector('.heatBreadth')!;
  expect(strip.textContent).toContain('1 up');
  expect(strip.textContent).toContain('1 down');
  expect(strip.textContent).toContain('Best BTC');
  expect(strip.querySelector('.heatCount')!.getAttribute('title')).toMatch(/^Of 3 .*1 stayed flat\. 1 more aren’t known\.$/);
  expect(cell('SOL').textContent).toContain('–');
  expect(cell('SOL').getAttribute('aria-label')).toContain('unknown');
  expect(cell('DUST')).toBeNull();
});
// Catches: a day's move shown under "1h" when the hours aren't read.
test('without hourly prices an hour is unknown', () => {
  draw({ span: 1 });
  expect(cell('BTC').textContent).toContain('–');
  expect(host.querySelector('.heatCount')).toBeNull();
});
test('the market in front is marked, and a press shows another one', () => {
  const show = vi.fn();
  draw({}, show);
  expect(cell('ETH').getAttribute('aria-current')).toBe('true');
  act(() => cell('BTC').click());
  expect(show.mock.calls).toEqual([['BTC-PERP']]);
});
// Catches: a cell that slides away under a hand when the volume changes, and shares that stay out for an hour because their prices came after the coins'.
test('cells keep their place while prices move, and markets that come later get one', () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 12, 10) });
  try {
    const coins = ['BTC', 'ETH', 'SOL', 'XRP'],
      shares = ['NVDA', 'TSLA', 'AAPL'],
      hears = new Set<() => void>();
    let now: Known<Record<string, Quote>> = known(
      Object.fromEntries(coins.map((c, i) => [`${c}-PERP`, quote('0.01', `${9 - i}0000000`)])),
    ).read();
    const plug = partial<Plug>({
      markets: known([...coins.map((c) => market(c)), ...shares.map((c) => market(c, 'stock'))]),
      quotes: {
        read: () => now,
        watch: (f) => {
          hears.add(f);
          return () => void hears.delete(f);
        },
      },
      positions: known<readonly Position[]>([]),
      watchlist: { ...known<readonly string[]>([]), set: () => {} },
    });
    const tell = (value: Record<string, Quote>) =>
      act(() => {
        now = { is: 'known', value, at: Date.now() };
        hears.forEach((f) => f());
        vi.advanceTimersByTime(3_100);
      });
    const props = { ...box, market: 'BTC-PERP', show: () => {}, chosen: {} };
    act(() => root.render(createElement(Engine.Provider, { value: plug }, createElement(Heatmap, props))));
    const at = () => coins.map((c) => cell(c).getAttribute('style'));
    const before = at(),
      turned = Object.fromEntries(coins.map((c, i) => [`${c}-PERP`, quote('-0.02', `${i + 1}0000000`)]));
    tell(turned);
    expect(cell('BTC').textContent).toContain('−2.00%');
    expect(at()).toEqual(before);
    tell({ ...turned, ...Object.fromEntries(shares.map((c) => [`${c}-PERP`, quote('0.01', '80000000')])) });
    expect(shares.every((c) => cell(c))).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
// Catches: a cell too thin to read or lying over another, at any size the desk gives it.
test.each([
  [692, 325],
  [522, 235],
  [672, 480],
  [340, 140],
])('every cell of %i by %i can be read and pressed', (w, h) => {
  const seats: Seat[] = Array.from({ length: 60 }, (_, i) => ({
    id: `M${i}`,
    section: (['crypto', 'crypto', 'stock', 'crypto', 'macro', 'index'] as const)[i % 6]!,
    weight: 100 / (i + 1) ** 0.5,
  })).slice(0, Math.floor((w * h) / 4300));
  const { cells } = laidOut(seats, w, h, true);
  expect(cells.length).toBeGreaterThan(seats.length * 0.6);
  for (const { at } of cells) {
    expect(Math.min(at.w, at.h * 1.7)).toBeGreaterThanOrEqual(40);
    expect(at.x + at.w).toBeLessThanOrEqual(w);
    expect(at.y + at.h).toBeLessThanOrEqual(h);
  }
  cells.forEach(({ at: a }, i) =>
    cells.slice(i + 1).forEach(({ at: b }) => expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)),
  );
});

test('a long ticker fits the narrow tiles on a shorter ultrawide without losing its last letters', () => {
  const name = wide('FARTCOIN');
  for (const height of [26, 44]) {
    const size = lettersFor(name, 46, height);
    expect(size.name).toBeGreaterThanOrEqual(9);
    expect(name * size.name * size.scale).toBeLessThanOrEqual(38);
  }
});
