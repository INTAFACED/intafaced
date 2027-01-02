// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Book, Known, Live, Market, Plug, Print } from '../../../plug';
import { Engine, Shell } from '../core';
import { barsOf, curveOf, flowOf, grow, largestOf, lasting, volumeAtPrice } from './flow-tools';
import { DepthCurve, LargeTrades, TradeFlow, VolumeProfile } from './FlowTools';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const T0 = 1_766_000_000_000;
const print = (n: number, side: 'buy' | 'sell', size: string, price = '100', at = T0 + n * 1000): Print => ({
  id: String(n),
  at,
  price,
  size,
  side,
});

// Catches: a side that is known further out made the market look one-sided, and a sum in floats that misses the exact one.
test('both sides are compared only as far as both are known, and to the last digit', () => {
  const curve = curveOf({
    bids: [
      { price: '99', size: '0.1' },
      { price: '98', size: '0.2' },
    ],
    asks: [
      { price: '101', size: '0.3' },
      { price: '102', size: '0.000000001' },
      { price: '150', size: '9999' },
    ],
  })!;
  expect([curve.mid, curve.spread, curve.reach]).toEqual(['100', '2', '2']);
  expect(curve.bids.at(-1)!.total).toBe('29.5');
  expect(curve.asks.map((one) => one.total)).toEqual(['30.3', '30.300000102']);
  expect(curve.shares[0] + curve.shares[1]).toBe(100n);
});
test('without two sides, or with prices that cross, there is no curve', () => {
  const [low, high] = [
    { price: '99', size: '1' },
    { price: '100', size: '1' },
  ];
  expect(curveOf({ bids: [low], asks: [] })).toBeNull();
  expect(curveOf({ bids: [high], asks: [low] })).toBeNull();
});
// Catches: trades counted twice, or a sum over a hole in time that says it is whole.
test('trades are remembered once, and only while nothing is missing between two lists', () => {
  const first = grow([], [print(2, 'buy', '1'), print(1, 'sell', '3')]);
  const next = grow(first, [print(3, 'buy', '0.1'), print(2, 'buy', '1')]);
  expect(next.map((one) => one.id)).toEqual(['3', '2', '1']);
  expect(flowOf(next)).toMatchObject({ buys: '110', sells: '300', net: '-190', count: 3 });
  expect(grow(next, [print(9, 'buy', '1'), print(8, 'buy', '1')]).map((one) => one.id)).toEqual(['9', '8']);
  expect(grow(next, [print(400, 'buy', '1'), print(3, 'buy', '0.1')]).map((one) => one.id)).toEqual(['400', '3']);
});
test('a trade without a side is in no sum and no bar', () => {
  const hits = grow([], [{ ...print(3, 'buy', '50'), unsided: true }, print(2, 'sell', '2'), print(0, 'buy', '1')]);
  expect(flowOf(hits)).toMatchObject({ buys: '100', sells: '200', net: '-100', count: 2, unsided: 1 });
  expect(flowOf([hits[0]!])).toBeNull();
  const { each, bars, running } = barsOf(hits, 4);
  expect([each, bars, running]).toEqual([
    1000,
    [
      { buy: 100, sell: 0 },
      { buy: 0, sell: 0 },
      { buy: 0, sell: 200 },
    ],
    [100, 100, -100],
  ]);
  expect(barsOf(hits, 1).bars.length).toBe(1);
  expect([lasting(200), lasting(42_000), lasting(130_000), lasting(3_600_000)]).toEqual(['0.2 s', '42 s', '2 min 10 s', '1 h']);
});

let root: Root;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly tell: (all: unknown[]) => void) {}
      observe(): void {
        this.tell([{ contentRect: { width: 500, height: 150 } }]);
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
const live = <T,>(state: Known<T>): Live<T> => ({ read: () => state, watch: () => () => {} });
const eth = partial<Market>({
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  kind: 'perp',
  open: true,
  sizeStep: '0.0001',
  priceStep: () => '0.1',
});
async function show(View: typeof DepthCurve, book: Known<Book>, prints: Known<readonly Print[]>) {
  const [bookFeed, printFeed] = [live(book), live(prints)],
    askBook = vi.fn(() => bookFeed);
  const plug = partial<Plug>({ mode: 'test', markets: live({ is: 'known', value: [eth], at: 0 }), book: askBook, prints: () => printFeed });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: eth.id, go: () => {} } as never}>
          <View id="a" market={eth.id} show={() => {}} w={550} h={250} chosen={{}} choose={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  return { said: document.body.textContent ?? '', askBook };
}
const BOOK: Book = { bids: [{ price: '99', size: '1000' }], asks: [{ price: '101', size: '3000' }] };
test('depth reads the live levels without a group of its own and says both sums', async () => {
  const { said, askBook } = await show(DepthCurve, { is: 'known', value: BOOK, at: 0 }, { is: 'loading' });
  expect(askBook).toHaveBeenCalledWith('ETH-PERP', undefined, true);
  expect(said).toContain('Bids $99.0K 25%');
  expect(said).toContain('Asks $303K 75%');
});
test('trade flow says its sums and what they rest on, and nothing where nothing is known', async () => {
  const { said } = await show(
    TradeFlow,
    { is: 'loading' },
    { is: 'known', value: [print(43, 'sell', '30'), print(1, 'buy', '10')], at: 0 },
  );
  expect(said).toContain('2 trades · 42 s');
  expect(said).toContain('Net −$2.00K');
  const none = await show(TradeFlow, { is: 'loading' }, { is: 'known', value: [], at: 0 });
  expect(none.said).toContain('Waiting for trades');
  expect(none.said).not.toContain('$');
});

// A large price can outweigh a larger number of units. Ties keep the newest first.
test('large trades are ranked by exact value without reordering the tape', () => {
  const hits = grow([], [print(3, 'buy', '1', '200'), print(2, 'sell', '2'), print(1, 'buy', '1', '200.000000000000001')]);
  // A float makes the larger buy look tied with the newer sell.
  expect(flowOf(hits)?.largest.id).toBe('1');
  expect(largestOf(hits, 2).map((t) => t.id)).toEqual(['1', '3']);
  expect(hits.map((t) => t.id)).toEqual(['3', '2', '1']);
});
// Counting a trade of unknown side as a sell changes the balance. Dropping it understates volume.
test('price bands preserve exact units by side, including trades without a side', () => {
  const hits = grow(
    [],
    [
      print(4, 'buy', '0.1', '100.1'),
      print(3, 'sell', '0.2', '100'),
      { ...print(2, 'sell', '0.3', '100'), unsided: true },
      print(1, 'sell', '0.4', '100.3'),
    ],
  );
  expect(volumeAtPrice(hits, '0.1', 2)).toEqual([
    { low: '100.3', high: '100.3', buy: '0', sell: '0.4', unknown: '0', total: '0.4' },
    { low: '100', high: '100.1', buy: '0.1', sell: '0.2', unknown: '0.3', total: '0.6' },
  ]);
  expect(volumeAtPrice([], '0.1', 10)).toEqual([]);
});
// Catches losing the smallest unit next to a large price, or moving an exact boundary into the lower band.
test('volume keeps one-atom differences and the first price spelling on ties', () => {
  const step = '0.000000000000000001';
  const hits = grow(
    [],
    [
      print(4, 'sell', step, '9007199254740993.00'),
      print(3, 'buy', '1', '9007199254740993'),
      print(2, 'buy', step, '9007199254740993.000000000000000001'),
    ],
  );
  expect(volumeAtPrice(hits, step, 2)).toEqual([
    { low: hits[2]!.price, high: hits[2]!.price, buy: step, sell: '0', unknown: '0', total: step },
    { low: hits[0]!.price, high: hits[0]!.price, buy: '1', sell: step, unknown: '0', total: '1.000000000000000001' },
  ]);
});
test('the two views label their actual sample and show only executed trades', async () => {
  const prints: Known<readonly Print[]> = { is: 'known', at: T0, value: [print(4, 'buy', '1'), print(1, 'sell', '2')] };
  for (const view of [LargeTrades, VolumeProfile]) {
    const { said, askBook } = await show(view, { is: 'loading' }, prints);
    expect(said).toContain('2 trades · 3 s');
    expect(said).toContain(view === LargeTrades ? 'Large trades' : 'Volume by price');
    expect(askBook).not.toHaveBeenCalled();
  }
});
