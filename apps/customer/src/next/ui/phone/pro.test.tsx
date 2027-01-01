// @vitest-environment happy-dom
/** Pro on the phone writes the desk's own order, from the book and from the fields, and sends nothing by itself. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Draft, Known, Market, Order, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Unsent } from '../../plug/unsent.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { Opens, type Any } from './opens.ts';
import { Pro } from './pro.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  live = <T,>(value: T) => still(is(value)),
  none = live([] as never);
type Trade = Extract<Page, { k: 'trade' }>;
const LONG: Trade = { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' };
let orders: Readonly<Record<string, Unsent>>, root: Root, box: HTMLElement, opened: Any[];
const send = vi.fn(),
  review = vi.fn();
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  localStorage.setItem('intafaced:switch:one-line', '0');
  orders = {};
  send.mockClear();
  review.mockClear();
});
const shut = async (): Promise<void> => {
  await act(async () => root.unmount());
  box.remove();
};
afterEach(shut);
async function open(page: Trade = LONG, positions: Partial<Position>[] = [], waiting: Partial<Order>[] = []): Promise<void> {
  opened = [];
  const plug = partial<Plug>({
    mode: 'test',
    account: live(partial<Account>({ equity: '5000', free: '5000', marginUsed: '0' })),
    who: live({ as: 'person', name: 'TEST' } as never),
    positions: live(positions as Position[]),
    orders: live(waiting as Order[]),
    holds: none,
    holdings: none,
    fills: none,
    records: none,
    stopEntries: live(true),
    trails: live(true),
    manyTargets: live(true),
    markets: live([
      partial<Market>({
        id: 'BTC-PERP',
        base: 'BTC',
        quote: 'USDC',
        kind: 'perp',
        open: true,
        maxLeverage: 40,
        sizeStep: '0.001',
        priceStep: () => '1',
        minValue: '10',
      }),
    ]),
    quote: () =>
      live(partial<Quote>({ mark: '60000', last: '60000', bid: '59999', ask: '60001', high24h: '60000', low24h: '60000', change24h: '0' })),
    book: () =>
      live({
        bids: ['59999', '59998', '59997'].map((price) => ({ price, size: '0.5' })),
        asks: ['60001', '60002', '60003'].map((price) => ({ price, size: '0.25' })),
      } as never),
    candles: () => Object.assign(none, { older: async () => false }),
    kept: <T,>(_: string, first: T) => ({ ...live(first), set: () => undefined }),
    preview: () =>
      partial<Preview>({
        problems: [],
        size: '0.05',
        value: '2999.85',
        liquidation: { before: null, after: null },
        before: {},
        after: {},
      } as never),
    review,
    send,
    daily: partial<NonNullable<Plug['daily']>>({
      asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', markets: ['BTC-PERP'], future: 'BTC-PERP' })),
      assets: none,
    }),
    unsent: {
      all: live({ of: 'TEST', orders }),
      keep: (place, one) => {
        const { [place]: _, ...rest } = orders;
        orders = one ? { ...rest, [place]: { ...one, at: Date.now() - 60_000 } } : rest;
      },
    },
  });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Opens.Provider value={(next) => void (next && opened.push(next))}>
          <Pro page={page} at={0} />
        </Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
}
const field = (name: string) => box.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
const write = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = (words: string) => act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
const check = (words: string) =>
  act(async () =>
    [...box.querySelectorAll('label')]
      .find((b) => b.textContent === words)!
      .querySelector('input')!
      .click(),
  );
const row = (price: string) => act(async () => box.querySelector<HTMLElement>(`.p-rows [data-price="${price}"]`)!.click());
const count = (unit: string) =>
  act(async () => {
    const list = box.querySelector<HTMLSelectElement>('select[aria-label="Size in"]')!;
    list.value = unit;
    list.dispatchEvent(new Event('change', { bubbles: true }));
  });
const asked = (): Draft => (opened.at(-1) as Extract<Any, { k: 'sure' }>).draft;

// Catches: a row of the book that sends an order, or a price that is another one than the row that was touched.
it('takes the price of a row in the book, and only the review can send it', async () => {
  await open();
  await count('base');
  await write('Size', '0.05');
  await row('59998');
  await check('Post only');
  expect(field('Limit price').value).toBe('59998');
  expect([opened.length, send.mock.calls.length, review.mock.calls.length]).toEqual([0, 0, 0]);
  await press('Review');
  expect(opened[0]!.k).toBe('sure');
  expect(asked()).toMatchObject({
    do: 'open',
    side: 'long',
    kind: 'limit',
    price: '59998',
    lasts: 'maker only',
    size: { in: 'base', amount: '0.05' },
    stop: expect.stringMatching(/^5\d{4}$/),
  });
  expect(send).not.toHaveBeenCalled();
});
// Catches: a long's limit, stop or target in the short that is written next, where it would fill or fire at once.
it('takes the amount along to the other side, and no price', async () => {
  await open();
  await count('base');
  await write('Size', '0.05');
  await row('59997');
  await press('Short');
  await press('Market');
  await press('Review');
  expect(asked()).toMatchObject({ do: 'open', side: 'short', kind: 'market', size: { in: 'base', amount: '0.05' } });
  expect(Number((asked() as { stop: string }).stop)).toBeGreaterThan(60000);
  await shut();
  // Each side is there again as it was left, after the page was loaded anew too.
  await open();
  expect([field('Size').value, field('Limit price').value]).toEqual(['0.05', '59997']);
  expect(box.textContent).toContain('Unsent order from');
});
// Catches: a close at a limit that opens a new trade, or closes another share than the one that stands there.
it('closes a share of the open trade with Reduce only', async () => {
  await open({ ...LONG, side: 'short' }, [
    {
      market: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      mark: '60000',
      value: '6000',
      entry: '59000',
      leverage: '5',
      openedAt: 1,
      marginMode: 'cross',
      stop: null,
      target: null,
      guards: [],
      guardsRead: 'known',
    },
  ]);
  await check('Reduce only');
  await row('60003');
  await press('Review');
  expect(asked()).toEqual({ market: 'BTC-PERP', kind: 'limit', price: '60003', do: 'close', share: '0.5' });
});
// Catches: somebody who asked Search for one order and finds an older one in its place.
it('is the order that a sentence said, whatever was left unsent', async () => {
  await open();
  await write('Size', '100');
  await shut();
  await open({ ...LONG, amount: '250', at: '58000', stop: '57000' });
  await press('Review');
  expect(asked()).toMatchObject({ size: { in: 'quote', amount: '250' }, kind: 'limit', price: '58000', stop: '57000' });
});
