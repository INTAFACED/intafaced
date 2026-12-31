// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Known, Plug, Quote } from '../../plug.ts';
import type { Alerts, Asset, Board, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Tiles } from './tiles.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./small.tsx', () => ({ Small: () => null, useSinceTone: () => undefined }));

const partial = <T,>(value: Partial<T>): T => value as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const NAMES = {
  SP500: 'S&P 500',
  XYZ100: 'US Tech 100',
  CL: 'US Oil',
  SILVER: 'Silver',
  AAPL: 'Apple',
  MSFT: 'Microsoft',
  GOOGL: 'Alphabet',
  MSTR: 'Strategy',
};
const all = Object.entries(NAMES).map(([id, name]) =>
  partial<Asset>({ id, symbol: id, name, main: `${id}-PERP`, markets: [`${id}-PERP`] }),
);

// Catches: "S&P 50(" on Home, a name without a shorter form in a place that is too narrow for it (#21138).
test('no name on a Home tile is cut, down to the narrowest tile', async () => {
  // As measured in a window of 1561 px beside open trades: 34 px for the name, whose letters are about 5.6 px wide.
  const LETTER = 5.6;
  let room = 200;
  const wide = (text: string): number => Math.round(text.length * LETTER);
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return wide(this.textContent!);
    }),
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => room),
  ];
  const asks = new Set<() => void>();
  class Observer {
    seen = new Set<Element>();
    constructor(told: (all: { target: Element }[]) => void) {
      asks.add(() => told([...this.seen].map((target) => ({ target }))));
    }
    observe = (el: Element) => void this.seen.add(el);
    unobserve = (el: Element) => void this.seen.delete(el);
    disconnect = () => this.seen.clear();
  }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    rows = Object.fromEntries(all.map((a) => [a.id, partial<Figures>({ week: '0.1' })])),
    plug = partial<Plug>({
      markets: cell(known([])),
      quotes: cell(known({})),
      quote: () => cell(known(partial<Quote>({ mark: '100' }))),
      watchlist: { ...cell(known<readonly string[]>([])), set: () => undefined },
      orders: cell(known([])),
      daily: partial<MarketsPart>({
        assets: cell(known(all)),
        board: cell(known(partial<Board>({ rows }))),
        alerts: partial<MarketsPart['alerts']>(cell(known(partial<Alerts>({ list: [] })))),
        asset: (id) => {
          const a = all.find((x) => x.id === id || x.main === id);
          return a ? cell(known(a)) : cell<Asset>();
        },
      }),
    });
  const shown = (px: number) => {
    room = px;
    act(() => asks.forEach((ask) => ask()));
    return [...host.querySelectorAll('.t-top b')].map((b) => {
      const fits = b.querySelector('.fits')!;
      return [...fits.children].filter(
        (el) => !fits.classList.contains('tight') || (el !== fits.firstElementChild && !el.matches('.gone')),
      );
    });
  };
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Tiles many={all.length} mine={new Set()} begins={false} />
        </HouseIs.Provider>,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(501));
    const words = (px: number) => shown(px).map((els) => els.map((el) => el.textContent).join('|'));
    expect(words(200).sort()).toEqual(Object.values(NAMES).sort());
    expect(words(48)).toEqual(expect.arrayContaining(['S&P 500', 'Tech 100']));
    const least = words(34);
    expect(least).toHaveLength(all.length);
    expect(least.filter((name) => wide(name) > 34)).toEqual([]);
    expect(least).toEqual(expect.arrayContaining(['S&P', 'Tech', 'Silver', 'MSFT']));
    // The row keeps this much room free (`.t-name` in glass.css), also beside a longer change.
    const kept = [...host.querySelectorAll<HTMLElement>('.t-top b')].map((b) => b.dataset.least);
    expect(kept.sort()).toEqual(['AAPL', 'GOOGL', 'MSFT', 'MSTR', 'Oil', 'S&P', 'Silver', 'Tech']);
  } finally {
    act(() => root.unmount());
    host.remove();
    spies.forEach((spy) => spy.mockRestore());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
