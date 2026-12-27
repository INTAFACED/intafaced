// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Book as Depth, Live, Market, Plug, Quote } from '../../../plug';
import { Engine, Shell } from '../core';
import { Book, BookBox, Tape } from './Book';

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

const pepe = partial<Market>({
  id: 'kPEPE-PERP',
  base: 'kPEPE',
  quote: 'USDC',
  kind: 'perp',
  open: true,
  sizeStep: '1',
  priceStep: () => '0.000001',
});
const cheap = partial<Plug>({
  mode: 'test',
  orders: known([]),
  markets: known([pepe]),
  quote: () => known(partial<Quote>({ mark: '0.003815', last: '0.003815' })),
  candles: () => ({ ...known([]), older: async () => false }),
  trades: known([]),
  prints: () =>
    known([
      { id: 'a', price: '0.003815', size: '10523', side: 'buy', at: Date.now() },
      { id: 'b', price: '0.003815', size: '241668', side: 'buy', at: Date.now() },
    ] as never),
  book: () =>
    known(
      partial<Depth>({
        asks: [
          { price: '0.003816', size: '683890' },
          { price: '0.003817', size: '12010313' },
        ],
        bids: [{ price: '0.003814', size: '4938330' }],
      }),
    ),
});
const shown = async (wide: number, what: 'book' | 'tape') => {
  width = wide;
  await act(async () =>
    root.render(
      <Engine.Provider value={cheap}>
        <Shell.Provider value={{ market: pepe.id, at: () => {}, go: () => {} } as never}>
          {what === 'book' ? <BookBox key={wide} m={pepe} /> : <Tape key={wide} m={pepe} large={false} />}
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  return [...document.querySelectorAll('.level:not(.labels)')].map((row) =>
    [...row.querySelectorAll('span')].map((one) => one.textContent!.replace('▲ ', '')),
  );
};

// Catches: on the film's desk "0.003821" and "15,574,701" were printed over each other, and the price step over the box's name (27 Dec 2026).
test('beside a long price sizes and sums are said as short as the narrow box needs, and the hint tells them whole', async () => {
  expect(await shown(195, 'book')).toEqual([
    ['0.003816', '683,890', '684K'],
    ['0.003817', '12.0M', '12.7M'],
    ['0.003814', '4.94M', '4.94M'],
  ]);
  expect(document.querySelector<HTMLElement>('[data-price="0.003817"]')?.title).toContain('12,010,313 kPEPE');
  expect(document.querySelector('.head b')?.textContent).toBe('Book');
  expect((await shown(330, 'book'))[1]).toEqual(['0.003817', '12,010,313', '12.7M']);
  expect(document.querySelector('.head b')?.textContent).toBe('Order book');
  expect(await shown(194, 'tape')).toEqual([
    ['0.003815', '10.5K'],
    ['0.003815', '242K'],
  ]);
  expect([...document.querySelectorAll<HTMLElement>('.level.tape:not(.labels)')].map((row) => row.title)).toEqual([
    'Set limit · 10,523 kPEPE',
    'Set limit · 241,668 kPEPE',
  ]);
  expect((await shown(330, 'tape'))[1]).toEqual(['0.003815', '241,668']);
  // Both sides together, beside "1 bids · 2 asks": in full they ran into it, and the coin's name was cut.
  await shown(236, 'book');
  expect(document.querySelector('.balance [data-open]')?.textContent).toBe('4.94M / 12.7M kPEPE');
});
