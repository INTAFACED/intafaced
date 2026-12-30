// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../../../live/cell';
import type { Book as Depth, Live, Market, Plug, Print, Quote } from '../../../plug';
import { day, Engine, Shell, time } from '../core';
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

// Catches both tapes formatting the entire trade history on every new print, or ignoring a correction under the same ID.
test('a tick redraws only the new and corrected trades even when the feed rebuilds every row', async () => {
  width = 320;
  const priceStep = vi.fn(() => '1'),
    btc = { ...eth, id: 'BTC-PERP', base: 'BTC', priceStep },
    at = vi.fn(),
    now = Date.now(),
    trade = (i: number): Print => ({ id: String(i), at: now - i * 1000, price: String(60100 - i), side: 'buy', size: '1' }),
    history = Array.from({ length: 40 }, (_, i) => trade(i + 1)),
    prints = cell<readonly Print[]>({ is: 'known', at: now, value: history }),
    plug = partial<Plug>({ mode: 'test', prints: () => prints });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: btc.id, at } as never}>
          <Tape m={btc} large={false} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const tape = () => [...document.querySelectorAll<HTMLButtonElement>('.printsList button')];
  expect(tape()).toHaveLength(40);
  priceStep.mockClear();
  const next = [trade(0), ...history.map((t) => ({ ...t }))];
  next[1] = { ...next[1]!, price: '60001', side: 'sell', size: '2' };
  await act(async () => prints.set({ is: 'known', at: now + 1, value: next }));
  expect(tape()[0]?.textContent).toContain('▲ 60,100');
  expect(tape()[1]?.textContent).toContain('▼ 60,001');
  expect(tape()[1]?.textContent).toContain('2.0000');
  tape()[1]!.click();
  expect(at).toHaveBeenCalledWith('60001', btc.id);
  expect(priceStep).toHaveBeenCalledTimes(2);
});

// Catches a retained trade still showing yesterday's time as if it were from today.
test('an unchanged trade beyond the gap switches to its date on the first tick of a new day', async () => {
  width = 320;
  const noon = new Date(2026, 5, 10, 12).getTime(),
    earlier: Print = { id: 'old', price: '1575', size: '1', side: 'buy', at: noon - 600_000 },
    prints = cell<readonly Print[]>(),
    plug = partial<Plug>({ mode: 'test', prints: () => prints }),
    now = vi.spyOn(Date, 'now').mockReturnValue(noon),
    tick = (at: number) => prints.set({ is: 'known', value: [{ ...earlier, id: String(at), at }, { ...earlier }], at }),
    stamp = () => document.querySelector('.tape.past small')?.textContent;
  try {
    tick(noon);
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ market: eth.id, at: () => {} } as never}>
            <Tape m={eth} large={false} />
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    expect(stamp()).toBe(time(earlier.at));
    now.mockReturnValue(noon + 86_400_000);
    await act(async () => tick(Date.now()));
    expect(stamp()).toBe(day(earlier.at));
  } finally {
    now.mockRestore();
  }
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
  const card = document.querySelector<HTMLElement>('[role="tooltip"]')!;
  expect(card.parentElement?.className).toBe('summit');
  expect(card.hasAttribute('popover')).toBe(false);
  expect([card.style.left, card.style.top]).toEqual(['860px', '245px']);
});
