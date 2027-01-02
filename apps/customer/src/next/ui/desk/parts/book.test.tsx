// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Book as Depth, Live, Market, Plug, Quote, Who } from '../../../plug';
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
    who: known(partial<Who>({ as: 'visitor' })),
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
  who: known(partial<Who>({ as: 'visitor' })),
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

// Catches: a last price and a list of trades that stand still after a cut and look like those of now; and rows that jump when that is said.
test('trades that stopped are grey and say how old they are, and no row is added or moved for it', async () => {
  width = 320;
  const listeners = new Set<() => void>();
  const row = { id: 'a', price: '0.003815', size: '10523', side: 'buy', at: Date.now() };
  const live = { is: 'known', value: [row], at: 0 } as const,
    fresh = { is: 'known', value: partial<Quote>({ mark: '0.003815', last: '0.003815' }), at: 0 } as const;
  let [prints, quote]: [unknown, unknown] = [live, fresh];
  const following = (read: () => unknown) => ({ read, watch: (f: () => void) => (listeners.add(f), () => void listeners.delete(f)) });
  const plug = partial<Plug>({ ...cheap, prints: () => following(() => prints) as never, quote: () => following(() => quote) as never });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: pepe.id, at: () => {}, go: () => {} } as never}>
          <Book m={pepe} />
          <Tape m={pepe} large={false} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const list = () => document.querySelector('.printsList')!,
    mid = () => document.querySelector('.mid')!,
    turn = async (to: [unknown, unknown]) => {
      [prints, quote] = to;
      await act(async () => listeners.forEach((f) => f()));
    };
  const rowsThen = list().innerHTML;
  const at = Date.now() - 4_000;
  await turn([
    { ...live, is: 'old', at },
    { ...fresh, value: { ...fresh.value, tradesOf: at } },
  ]);
  expect(list().classList.contains('before')).toBe(true);
  expect(list().innerHTML).toBe(rowsThen);
  expect(document.querySelector('.tape.labels')!.textContent).toMatch(/\d s old$/);
  expect(mid().querySelector('b')!.className).toBe('before');
  expect(mid().textContent).toMatch(/\d s old$/);
  await turn([live, fresh]);
  expect(list().classList.contains('before')).toBe(false);
  expect(document.querySelector('.tape.labels')!.textContent).toMatch(/Time$/);
  expect(mid().textContent).not.toContain('old');
});

// Catches: a price card inside its box, whose corner its place then counts from, so that beside the chart it stood outside the window (#19880);
// and one that is an open popover, which switches off the desk's keys, the closing ones too. Types and lint see no layers.
test('the card of a price is drawn on the desk itself, beside its row, and is no popover', async () => {
  vi.stubGlobal('innerWidth', 1600);
  width = 320;
  const plug = partial<Plug>({
    ...cheap,
    account: known({}) as never,
    positions: known([{ market: pepe.id }]) as never,
    whatIf: () => ({ positions: [], equity: '1', free: '1', openProfit: '0' }) as never,
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: pepe.id, at: () => {}, go: () => {} } as never}>
          <div className="summit">
            <div className="box">
              <Book m={pepe} />
            </div>
          </div>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const row = document.querySelector<HTMLElement>('[data-price="0.003814"]')!;
  row.getBoundingClientRect = () => new DOMRect(1100, 300, 200, 20);
  await act(async () => row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  // Its files come with the first hand that rests on a price.
  await act(async () => void (await import('./PriceCard')));
  const card = document.querySelector<HTMLElement>('[role="tooltip"]')!;
  expect(card.parentElement?.className).toBe('summit');
  expect(card.hasAttribute('popover')).toBe(false);
  expect([card.style.left, card.style.top]).toEqual(['860px', '245px']);
});

// Catches: 10 Hz book updates replacing row DOM nodes or breaking click price / hover pause / transform depth bars.
test('live book updates reuse row nodes, scale depth bars by transform, click the shown price, and pause under pointer', async () => {
  width = 320;
  const bookWatchers = new Set<() => void>(),
    quoteWatchers = new Set<() => void>(),
    picked: [string, string][] = [];
  let depth: Depth = partial<Depth>({
      asks: [
        { price: '1575.3', size: '10' },
        { price: '1575.4', size: '30' },
      ],
      bids: [
        { price: '1575.2', size: '20' },
        { price: '1575.1', size: '20' },
      ],
    }),
    quote: Quote = partial<Quote>({ mark: '1575.2', last: '1575.2' });
  const plug = partial<Plug>({
    mode: 'test',
    who: known(partial<Who>({ as: 'visitor' })),
    orders: known([]),
    markets: known([eth]),
    quote: () => ({
      read: () => ({ is: 'known', value: quote, at: 0 }),
      watch: (f) => (quoteWatchers.add(f), () => void quoteWatchers.delete(f)),
    }),
    candles: () => ({ ...known([]), older: async () => false }),
    trades: known([]),
    book: () => ({
      read: () => ({ is: 'known', value: depth, at: 0 }),
      watch: (f) => (bookWatchers.add(f), () => void bookWatchers.delete(f)),
    }),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: eth.id, at: (px: string, id: string) => picked.push([px, id]), go: () => {} } as never}>
          <Book m={eth} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const askBtns = [...document.querySelectorAll<HTMLButtonElement>('.asks .level')],
    bidBtns = [...document.querySelectorAll<HTMLButtonElement>('.bids .level')],
    bar = askBtns[0]!.querySelector<HTMLElement>('i')!;
  expect(bar.style.transform).toBe('scaleX(0.25)');
  expect(bar.style.width).toBe('');

  // Tick new book prices and quote without changing row count: same DOM nodes, updated text & transform.
  depth = partial<Depth>({
    asks: [
      { price: '1576.0', size: '50' },
      { price: '1576.1', size: '50' },
    ],
    bids: [
      { price: '1575.8', size: '25' },
      { price: '1575.7', size: '25' },
    ],
  });
  quote = partial<Quote>({ mark: '1575.9', last: '1575.9' });
  await act(async () => {
    bookWatchers.forEach((f) => f());
    quoteWatchers.forEach((f) => f());
  });
  expect([...document.querySelectorAll('.asks .level')]).toEqual(askBtns);
  expect([...document.querySelectorAll('.bids .level')]).toEqual(bidBtns);
  expect(askBtns[0]!.dataset.price).toBe('1576.0');
  expect(askBtns[0]!.querySelector('span')!.textContent).toBe('1,576.0');
  expect(bar.style.transform).toBe('scaleX(0.5)');
  expect(document.querySelector('.mid b')!.textContent).toBe('1,575.9');
  expect(document.querySelector('.mid b')!.className).toBe('pos');
  expect(document.querySelector('.mid small')!.textContent).toBe('Spread 0.2');

  // Clicking the reused button sends the exact updated price it displays.
  await act(async () => askBtns[0]!.click());
  expect(picked).toEqual([['1576.0', 'ETH-PERP']]);

  // Pointer enter pauses updates; pointer leave catches up to the latest live book.
  const stairs = document.querySelector<HTMLElement>('.stairs')!;
  await act(async () => stairs.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  expect(document.querySelector('.mid small')!.textContent).toBe('Paused');
  depth = partial<Depth>({
    asks: [
      { price: '1580.0', size: '10' },
      { price: '1580.1', size: '10' },
    ],
    bids: [
      { price: '1579.9', size: '10' },
      { price: '1579.8', size: '10' },
    ],
  });
  await act(async () => bookWatchers.forEach((f) => f()));
  expect(askBtns[0]!.dataset.price).toBe('1576.0');
  await act(async () => stairs.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })));
  expect(document.querySelector<HTMLButtonElement>('.asks .level')!.dataset.price).toBe('1580.0');
  expect(document.querySelector('.mid small')!.textContent).toBe('Spread 0.1');

  // Return to React's last rendered price (1580.0) while changing level count after a direct-DOM update to 1581.0
  // (P -> Q -> P + level-count change): React skips patching ask[0] because its last rendered props already held P,
  // so writeRow must compare against the live DOM and restore P.
  depth = partial<Depth>({
    asks: [
      { price: '1581.0', size: '12' },
      { price: '1581.1', size: '8' },
    ],
    bids: [
      { price: '1580.9', size: '10' },
      { price: '1580.8', size: '10' },
    ],
  });
  await act(async () => bookWatchers.forEach((f) => f()));
  expect(document.querySelector<HTMLButtonElement>('.asks .level')!.dataset.price).toBe('1581.0');

  depth = partial<Depth>({
    asks: [
      { price: '1580.0', size: '10' },
      { price: '1580.1', size: '10' },
      { price: '1580.2', size: '30' },
    ],
    bids: [
      { price: '1579.9', size: '10' },
      { price: '1579.8', size: '10' },
    ],
  });
  await act(async () => bookWatchers.forEach((f) => f()));
  const ask0 = document.querySelector<HTMLButtonElement>('.asks .level')!;
  expect(ask0.dataset.price).toBe('1580.0');
  expect([...ask0.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['1,580.0', '10.0000', '10.000']);
  expect(ask0.querySelector<HTMLElement>('i')!.style.transform).toBe('scaleX(0.2)');
  picked.length = 0;
  await act(async () => ask0.click());
  expect(picked).toEqual([['1580.0', 'ETH-PERP']]);
});
