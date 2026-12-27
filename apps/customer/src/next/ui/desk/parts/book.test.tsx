// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Book as Depth, Live, Market, Plug, Quote } from '../../../plug';
import { Engine, Shell } from '../core';
import { Book } from './Book';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Live<T> => {
  const state = { is: 'known', value, at: 0 } as const;
  return { read: () => state, watch: () => () => {} };
};
let root: Root,
  width = 0;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly tell: (all: unknown[]) => void) {}
      observe(): void {
        this.tell([{ contentRect: { width, height: 480 } }]);
      }
      disconnect(): void {}
    },
  );
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const eth = partial<Market>({
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  kind: 'perp',
  open: true,
  sizeStep: '0.0001',
  priceStep: () => '0.1',
});
const rows = async (wide: number): Promise<(string | null)[][]> => {
  width = wide;
  const plug = partial<Plug>({
    mode: 'test',
    orders: known([]),
    markets: known([eth]),
    quote: () => known(partial<Quote>({ mark: '1575.3', last: '1575.3' })),
    candles: () => ({ ...known([]), older: async () => false }),
    trades: known([]),
    book: () =>
      known(
        partial<Depth>({
          asks: [
            { price: '1575.3', size: '343.5323' },
            { price: '1575.4', size: '1009.5168' },
          ],
          bids: [{ price: '1575.2', size: '0.0078' }],
        }),
      ),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: eth.id, at: () => {}, go: () => {} } as never}>
          <Book key={wide} m={eth} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  return [...document.querySelectorAll('.depth .level')].map((row) => [...row.querySelectorAll('span')].map((one) => one.textContent));
};

// Catches: in the narrow order book of a laptop "147.2025" and "5,450.580" ran into each other and read as one figure (27 Dec 2026).
test('in a narrow book sizes and sums stay short enough to stand apart, and a wide one tells them whole', async () => {
  expect(await rows(195)).toEqual([
    ['1,575.3', '343.5323', '343.532'],
    ['1,575.4', '1,009.52', '1,353.0'],
    ['1,575.2', '0.0078', '0.008'],
  ]);
  // What the row has no room for stands in its hint.
  expect(document.querySelector<HTMLElement>('[data-price="1575.4"]')?.title).toContain('1,009.5168 ETH');
  expect(await rows(320)).toEqual([
    ['1,575.3', '343.5323', '343.532'],
    ['1,575.4', '1,009.5168', '1,353.049'],
    ['1,575.2', '0.0078', '0.008'],
  ]);
});
