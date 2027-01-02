// @vitest-environment happy-dom
/** A thousand open orders over many markets, in the book, the table and the charts. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../../../live/cell';
import type { Book as Depth, Live, Market, Order, Plug, Position, Quote } from '../../../plug';
import { Stage } from '../chart/stage';
import { Engine, Shell } from '../core';
import { TicketLink } from '../Link';
import { Book } from './Book';
import { Ledger } from './Ledger';
import { onItsWay } from './UsualStop';

// The line above a list belongs to the desk's boxes, which don't stand here.
vi.mock('../after', async (real) => ({ ...(await real<object>()), AfterLine: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Live<T> => {
  const state = { is: 'known', value, at: 0 } as const;
  return { read: () => state, watch: () => () => {} };
};
const IDS = Array.from({ length: 20 }, (_, i) => `C${i}-PERP`);
const markets = IDS.map((id) =>
  partial<Market>({
    id,
    base: id.split('-')[0]!,
    quote: 'USDC',
    kind: 'perp',
    group: 'crypto',
    open: true,
    sizeStep: '0.001',
    priceStep: () => '1',
  }),
);
/** How often anybody asked an order for its market or its name. */
let looks = 0;
/** Fifty for each market: limit orders at 1000 to 1024, a stop at a price of its own, and some that wait for another order. */
const make = (): readonly Order[] =>
  Array.from({ length: 1000 }, (_, i) => {
    const n = Math.floor(i / IDS.length),
      market = IDS[i % IDS.length]!,
      id = `TEST-${i}`,
      stop = n >= 25,
      one = partial<Order>({
        side: 'buy',
        kind: stop ? 'stop' : 'limit',
        size: '1',
        filled: i % 3 ? '0' : '0.5',
        price: stop ? null : String(1000 + n),
        trigger: stop ? '1030' : null,
        closesOnly: stop,
        at: 0,
        ...(stop && { role: 'stop' }),
        // Of every third market no stop waits for anything.
        ...(n === 30 && i % IDS.length < 14 && { waitsFor: `TEST-${i % IDS.length}` }),
      });
    return Object.defineProperties(one, {
      id: { enumerable: true, get: () => (looks++, id) },
      market: { enumerable: true, get: () => (looks++, market) },
    });
  });
let root: Root, orders: readonly Order[];
const review = vi.fn();
const show = (plug: Partial<Plug>, what: React.ReactNode, market = IDS[3]!) =>
  act(async () =>
    root.render(
      <Engine.Provider
        value={partial<Plug>({
          mode: 'test',
          who: known({ as: 'person', name: 'TEST', blocked: null }),
          markets: known(markets),
          orders: known(orders),
          quote: () => known(partial<Quote>({ mark: '1005', last: '1005' })),
          candles: () => ({ ...known([]), older: async () => false }),
          prints: () => known([]),
          positions: known([]),
          account: known({}) as never,
          ...plug,
        })}
      >
        <Shell.Provider value={{ market, at: () => {}, go: () => {}, popup: () => {}, review } as never}>
          <TicketLink>{what}</TicketLink>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly tell: (all: unknown[]) => void) {}
      observe(): void {
        this.tell([{ contentRect: { width: 320, height: 480 } }]);
      }
      disconnect(): void {}
    },
  );
  review.mockClear();
  orders = make();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

// Catches: every tick of the book reads all open orders again, twice, and the desk of somebody with a thousand of them stalls (#19958);
// and an index that marks another market's price or a stop's as one's own order. Types and lint see neither.
test('the book marks one’s own limit prices of this market, and a tick reads no order again', async () => {
  const depth = (from: number) =>
      partial<Depth>({
        asks: [0, 1, 2].map((i) => ({ price: String(from + i), size: '1' })),
        bids: [1, 2, 3].map((i) => ({ price: String(from - i), size: '1' })),
      }),
    book = cell<Depth>(),
    own = () => [...document.querySelectorAll<HTMLElement>('.ownOrder')].map((row) => row.dataset.price),
    tick = (from: number) => act(async () => book.set({ is: 'known', at: from, value: depth(from) }));
  await show({ book: () => book }, <Book m={markets[3]!} />);
  await tick(1001);
  // All of them buy: a row of asks at the same price is somebody else's.
  expect(own()).toEqual(['1000']);
  looks = 0;
  await tick(1024);
  expect(own()).toEqual(['1023', '1022', '1021']);
  await tick(1031);
  expect(own()).toEqual([]);
  expect(looks).toBe(0);
  // A new list of orders is read afresh.
  orders = orders.filter((o) => o.price !== '1022');
  await show({ book: () => book }, <Book m={markets[3]!} />);
  await tick(1024);
  expect(own()).toEqual(['1023', '1021']);
});

// Catches: of several own orders in one row of the book only one can be seen, or a cancel there takes another one or all of them.
test('several own orders in one row are each seen, and each is cancelled by itself', async () => {
  const one = (id: string, side: 'buy' | 'sell', price: string, more: Partial<Order> = {}) =>
    partial<Order>({
      id,
      market: IDS[3]!,
      side,
      kind: 'limit',
      size: '2',
      filled: '0',
      price,
      trigger: null,
      closesOnly: false,
      at: 0,
      ...more,
    });
  orders = [
    one('a', 'buy', '1000'),
    one('b', 'buy', '1000', { filled: '0.5' }),
    // Finer than the rows: a bid stands in the row under it and an ask in the row above it.
    one('c', 'buy', '999.4'),
    one('d', 'sell', '1000.4'),
    // Not in the book yet.
    one('e', 'buy', '1000', { waitsFor: 'a' }),
    one('f', 'buy', '1000', { market: IDS[4]! }),
  ];
  const depth = partial<Depth>({
    asks: ['1001', '1002'].map((price) => ({ price, size: '9' })),
    bids: ['1000', '999'].map((price) => ({ price, size: '9' })),
  });
  await show({ book: () => known(depth) }, <Book m={markets[3]!} />);
  const at = (price: string) =>
      document.querySelector(`[data-price="${price}"]`)!.parentElement!.querySelector<HTMLButtonElement>('.ownHere')!,
    press = (button: HTMLButtonElement) => act(async () => button.click());
  await press(at('999'));
  await press(at('1001'));
  expect(review.mock.calls.map(([draft]) => draft)).toEqual([
    { do: 'cancel', orders: ['c'], market: IDS[3] },
    { do: 'cancel', orders: ['d'], market: IDS[3] },
  ]);
  review.mockClear();
  expect(at('1000').textContent).toBe('2');
  // This DOM has no popovers of its own.
  const panel = at('1000').parentElement!.querySelector<HTMLElement>('.ownPop')!,
    open = async () =>
      act(async () => {
        panel.hidePopover = () => {};
        panel.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' }));
      });
  await open();
  expect([...panel.querySelectorAll('.ownLine')].map((line) => line.textContent)).toEqual(['▲1,0002', '▲1,0001.5 / 2']);
  await press(panel.querySelector<HTMLButtonElement>('[aria-label="Cancel Buy 1.5 C3 at 1,000, of 2"]')!);
  await press([...panel.querySelectorAll('button')].find((b) => b.textContent === 'Cancel all 2')!);
  expect(review.mock.calls.map(([draft]) => draft)).toEqual([
    { do: 'cancel', orders: ['b'], market: IDS[3] },
    { do: 'cancel', orders: ['a', 'b'], market: IDS[3] },
  ]);
});

// Catches: choosing among a thousand orders compares each with each (#19958), or cancels one that has gone since or was never chosen.
test('of a thousand orders exactly the chosen ones are cancelled, without one that has gone, and the choice doesn’t read all of them for each', async () => {
  await show({}, <Ledger type="Open orders" />);
  const press = (label: string) =>
      act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent!.startsWith(label))!.click()),
    boxes = () => [...document.querySelectorAll<HTMLInputElement>('.pickOrder')],
    ids = orders.slice(0, 224).map((o) => o.id);
  await press('Select');
  for (let i = 0; i < 6; i++) await act(async () => document.querySelector('.scroll')!.dispatchEvent(new Event('scroll')));
  expect(boxes()).toHaveLength(224);
  await act(async () => boxes().forEach((box) => box.click()));
  expect(boxes().every((box) => box.checked)).toBe(true);
  await act(async () => boxes()[7]!.click());
  expect(boxes().flatMap((box, i) => (box.checked ? [] : [i]))).toEqual([7]);
  // The tenth has been filled meanwhile.
  orders = orders.filter((_, i) => i !== 10);
  looks = 0;
  await show({}, <Ledger type="Open orders" />);
  expect(looks).toBeLessThan(10_000);
  await press('Cancel selected (222)');
  expect(review).toHaveBeenCalledExactlyOnceWith({ do: 'cancel', orders: ids.filter((_, i) => i !== 7 && i !== 10) });
});

// Catches: a position without a stop that is offered none, or is offered a second one while the first is on its way.
test('a stop on its way is told for each market as it is told for one', async () => {
  const coming = IDS.filter((id) => onItsWay(orders, id));
  // Those whose awaited order is filled in part.
  expect(coming).toEqual([0, 3, 6, 9, 12].map((i) => IDS[i]));
  const positions = IDS.map((market) =>
    partial<Position>({
      market,
      side: 'long',
      size: '1',
      entry: '1000',
      mark: '1005',
      value: '1005',
      profit: '5',
      share: '0.005',
      leverage: '1',
      guardsRead: 'known',
      guards: [],
    }),
  );
  await show(
    { positions: known(positions), usualStop: known('0.05'), preview: () => ({ problems: [], ownIfStop: '-50' }) as never },
    <Ledger type="Positions" />,
  );
  const offered = [...document.querySelectorAll('.offerRow')].map((row) => row.previousElementSibling!.getAttribute('data-market'));
  expect(offered.sort()).toEqual(IDS.filter((id) => !coming.includes(id)).sort());
});

// Catches: each open chart reads all orders for itself at every change (#19958), or shows those of another market.
test('four charts show their own market’s orders and read the list once', () => {
  const canvas = () => {
    const c = document.createElement('canvas');
    vi.spyOn(c, 'getContext').mockReturnValue({} as never);
    return c;
  };
  const plug = partial<Plug>({
    candles: () => ({ ...known([]), older: async () => false }),
    quote: () => known(partial<Quote>({ mark: '1005', last: '1005' })),
    book: () => known(partial<Depth>({ asks: [], bids: [] })),
    positions: known([]),
    orders: known(orders),
    fills: known([]),
  });
  const setup = { iv: '1h', style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] } as const;
  const seen: number[] = [];
  const charts = markets.slice(0, 4).map((m) => {
    looks = 0;
    const s = new Stage(document.createElement('div'), [canvas(), canvas(), canvas()], plug, m, setup, {
      hands: { held: known(null) },
      still: true,
    } as never);
    seen.push(looks);
    return s;
  });
  try {
    charts.forEach((s, i) =>
      expect((Reflect.get(Reflect.get(s, 'money') as object, 'mine') as { orders: Order[] }).orders).toEqual(
        orders.filter((o) => o.market === IDS[i]),
      ),
    );
    // Only a chart's own fifty are looked at once the first one has read them all.
    expect(Math.max(...seen.slice(1))).toBeLessThan(1000);
  } finally {
    charts.forEach((s) => s.end());
  }
});
