// @vitest-environment happy-dom
/** Pro on the phone writes the desk's own order, from the book and from the fields, and sends nothing by itself. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mul, toStep } from '../../base/dec.ts';
import { still } from '../../base/still.ts';
import type { Account, Draft, Known, Market, Order, Plug, Position, Preview, Quote, Told } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Unsent } from '../../plug/unsent.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { Opens, type Any } from './opens.ts';
import { Pro } from './pro.tsx';
import { PhoneSent } from './sent.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  live = <T,>(value: T) => still(is(value)),
  none = live([] as never);
const keptLive = () => {
  const tell = new Set<() => void>();
  let now = is<readonly Told[]>([]);
  return {
    read: () => now,
    watch: (f: () => void) => (tell.add(f), () => void tell.delete(f)),
    set: (all: readonly Told[]) => {
      now = is(all);
      tell.forEach((f) => f());
    },
  };
};
type Trade = Extract<Page, { k: 'trade' }>;
const LONG: Trade = { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' };
let shelves: Record<string, never>;
let orders: Readonly<Record<string, Unsent>>, root: Root, box: HTMLElement, opened: Any[];
/** The phone around it: what was sent stands at its foot, whichever page is open. */
let after: (page: ReactNode) => JSX.Element;
/** What the engine has beside the plug below: their own largest slippage. */
let more: Partial<Plug>;
let became: ReturnType<typeof keptLive>;
const send = vi.fn(),
  review = vi.fn();
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  localStorage.setItem('intafaced:switch:one-line', '0');
  orders = {};
  shelves = {};
  more = {};
  became = keptLive();
  send.mockReset();
  review.mockReset();
});
const shut = async (): Promise<void> => {
  await act(async () => root.unmount());
  box.remove();
};
afterEach(async () => {
  await shut();
  vi.useRealTimers();
});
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
      still({
        is: 'known',
        at: Date.now(),
        value: partial<Quote>({
          mark: '60000',
          last: '60000',
          bid: '59999',
          ask: '60001',
          high24h: '60000',
          low24h: '60000',
          change24h: '0',
        }),
      }),
    setting: () => live({ leverage: '1', marginMode: 'cross' } as never),
    book: () =>
      live({
        bids: ['59999', '59998', '59997'].map((price) => ({ price, size: '0.5' })),
        asks: ['60001', '60002', '60003'].map((price) => ({ price, size: '0.25' })),
      } as never),
    candles: () => Object.assign(none, { older: async () => false }),
    kept: <T,>(name: string, first: T) => {
      const tell = new Set<() => void>();
      let as = is(first);
      return (shelves[name] ??= {
        read: () => as,
        watch: (f: () => void) => (tell.add(f), () => void tell.delete(f)),
        set: (value: T) => {
          as = is(value);
          tell.forEach((f) => f());
        },
      } as never) as never;
    },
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
    became,
    daily: partial<NonNullable<Plug['daily']>>({
      asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', markets: ['BTC-PERP'], future: 'BTC-PERP' })),
      assets: none,
    }),
    ...more,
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
  after = (page) => (
    <HouseIs.Provider value={partial<House>({ plug })}>
      <Opens.Provider value={(next) => void (next && opened.push(next))}>
        {page}
        <PhoneSent part="judges" plug={plug} />
        <PhoneSent part="line" plug={plug} at={0} />
      </Opens.Provider>
    </HouseIs.Provider>
  );
  await act(async () => root.render(after(<Pro page={page} at={0} />)));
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
const count = (unit: string, label = 'Size in') =>
  act(async () => {
    const list = box.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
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
// Catches: a phone that names the worst price and takes no other limit, that keeps one above the largest there is, or that changes the closes along with the orders.
it('opens the largest slippage on the worst price, and keeps only a limit that can be', async () => {
  const set = vi.fn();
  more = {
    slippage: { ...live({ open: null, close: '0.01', most: { open: '0.03', close: '0.05' } } as never), set } as never,
    preview: () =>
      partial<Preview>({
        problems: [],
        size: '0.05',
        value: '3000.05',
        worst: '61801',
        slip: { at: '0.03', own: false },
        liquidation: { before: null, after: null },
        before: {},
        after: {},
      } as never),
  };
  await open();
  await write('Size', '3000');
  await act(async () => box.querySelector<HTMLElement>('.p-slip')!.click());
  expect([field('Market orders').value, field('Market closes').value]).toEqual(['3', '1']);
  await write('Market orders', '4');
  expect(box.querySelector('.p-slips [role=alert]')!.textContent).toBe('From 0.01% to 3%, in steps of 0.01%.');
  await press('Save');
  expect(set).not.toHaveBeenCalled();
  await write('Market orders', '0.5');
  await press('Save');
  expect(set.mock.calls).toEqual([[{ open: '0.005', close: '0.01' }]]);
  expect([box.querySelector('.p-slips'), send.mock.calls.length, review.mock.calls.length]).toEqual([null, 0, 0]);
});
// Catches: the whole page gone at the moment somebody empties the price beside the book to type another.
it('keeps the book while the limit price is empty, and marks the row again once one stands there', async () => {
  await open();
  await row('59998');
  const picked = () => [...box.querySelectorAll<HTMLElement>('.p-rows .picked')].map((one) => one.dataset['price']);
  expect(picked()).toEqual(['59998']);
  await write('Limit price', '');
  expect([field('Limit price').value, picked().length, box.querySelectorAll('.p-rows .bid, .p-rows .ask').length]).toEqual(['', 0, 6]);
  await write('Limit price', '59997');
  expect(picked()).toEqual(['59997']);
});
// Catches: "1.000" that holds the order up without a word of why, or goes as one dollar.
it('asks whether a size of 1.000 is one or a thousand, and sends the one that was chosen', async () => {
  await open();
  await count('quote');
  await write('Size', '1.000');
  await press('Review');
  expect(opened).toEqual([]);
  await press('$1,000');
  await press('Review');
  expect(asked()).toMatchObject({ do: 'open', size: { in: 'quote', amount: '1000' } });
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
const HELD: Partial<Position> = {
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
};
// Catches: a close at a limit that opens a new trade, or closes another share than the one that stands there.
it('closes a share of the open trade with Reduce only', async () => {
  await open({ ...LONG, side: 'short' }, [HELD]);
  await check('Reduce only');
  await row('60003');
  await press('Review');
  expect(asked()).toEqual({ market: 'BTC-PERP', kind: 'limit', price: '60003', do: 'close', share: '0.5' });
});
// Catches: a close that was only to wait, sent as one that may trade at once.
it('closes with an order that only waits: Post only with Reduce only', async () => {
  await open({ ...LONG, side: 'short' }, [HELD]);
  await check('Reduce only');
  await row('60003');
  await check('Post only');
  await press('Review');
  expect(asked()).toMatchObject({ do: 'close', kind: 'limit', price: '60003', lasts: 'maker only' });
});
// Catches: 0.02 BTC typed and half of the trade closed, and more than is open made smaller without a word.
it('closes exactly the coins that were typed before Reduce only', async () => {
  await open({ ...LONG, side: 'short' }, [HELD]);
  await count('base');
  await write('Size', '0.02');
  await check('Reduce only');
  await row('60003');
  await press('Review');
  const { share } = asked() as { share: string };
  expect(asked()).toMatchObject({ do: 'close', kind: 'limit', price: '60003' });
  expect(toStep(mul('0.1', share, 'floor'), '0.001', 'floor')).toBe('0.02');
  await write('How much to close', '0.11');
  expect(box.textContent).toContain('Your position is only 0.1 BTC');
  // Counted in dollars by itself, all of it could read as more than is open, or leave a crumb.
  await count('quote', 'Close in');
  expect(field('How much to close').value).toBe('');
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

const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const holdFor = async (ms: number) => {
  const on = box.querySelector<HTMLElement>('.f-go .hold')!,
    at = (type: string) => on.dispatchEvent(Object.assign(new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true })));
  await act(async () => void at('keydown'));
  await later(ms);
  await act(async () => void at('keyup'));
  await later(20);
};
const ready = async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  review.mockImplementation(async (draft: Draft) => ({
    id: 'one',
    draft,
    words: 'TEST',
    until: Date.now() + 30_000,
    preview: { problems: [], size: '0.05', value: '2999.85', liquidation: { before: null, after: null }, before: {}, after: {} },
  }));
  await open();
  await count('base');
  await write('Size', '0.05');
  await row('59998');
};
const turnOn = async () => {
  await press('One-click trading');
  await press('Turn it on');
};
// Catches: an order that leaves unread before somebody asked for that, at a touch that slipped, or twice.
it('sends a small limit at a hold once that is switched on, and nothing at a touch', async () => {
  await ready();
  expect(box.querySelector('.f-go .hold')).toBeNull();
  await turnOn();
  expect(box.querySelector('.f-go .hold span')!.textContent).toBe('Hold to buy 0.05 BTC');
  expect(box.querySelector('.f-note')!.textContent).toContain('At 59,998 · SL 5');
  await row('59997');
  await holdFor(200);
  expect(send).not.toHaveBeenCalled();
  let answer!: (out: unknown) => void;
  send.mockImplementation((_, way) => (way.left(), new Promise((done) => (answer = done))));
  await holdFor(900);
  await holdFor(900);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]![0].draft).toMatchObject({ do: 'open', side: 'long', kind: 'limit', price: '59997' });
  expect(send.mock.calls[0]![1].atOnce).toEqual({ market: false, most: '10000' });
  await act(async () => answer({ result: 'accepted', filled: '0', price: null, orders: ['a'], protected: false }));
  expect(box.querySelector('.p-sent')!.textContent).toMatch(/^Placed: Buy 0.05 BTC at 59,997SL 5.* on fillTake it back$/);
  // Every other kind still opens its review.
  await press('Market');
  expect(box.querySelector('.f-go .hold')).toBeNull();
});
// Catches: an order without an answer that nobody hears of, because its page was closed meanwhile.
it('tells the answer in the row at the foot when Pro was closed', async () => {
  await ready();
  await turnOn();
  let answer!: (out: unknown) => void;
  send.mockImplementation((_, way) => (way.left(), new Promise((done) => (answer = done))));
  await holdFor(900);
  await act(async () => root.render(after(null)));
  await act(async () => answer({ result: 'unanswered', words: 'TEST no answer yet' }));
  await later(50);
  expect(box.querySelector('.p-sent[role=alert]')!.textContent).toContain('no answer from the exchange yet');
  // In full it is the same order.
  await act(async () => box.querySelector<HTMLElement>('.p-sent .p-words')!.click());
  expect(opened.at(-1)).toMatchObject({ k: 'done', out: { result: 'unanswered' }, draft: { price: '59998' } });
  expect(box.querySelector('.p-sent[role=alert]')).not.toBeNull();
  expect(send).toHaveBeenCalledOnce();
});
// Catches: "no answer yet" that goes away in silence, so that nobody knows whether to send it again.
it('says what became of an order that had no answer at first', async () => {
  await ready();
  await turnOn();
  send.mockImplementation(
    async (_, way) => (way.left(), { result: 'unanswered', words: 'TEST Sent at 11:00, no answer yet.', presses: ['one'] }),
  );
  await holdFor(900);
  expect(box.querySelector('.p-sent')!.textContent).toContain('Buy 0.05 BTC: no answer from the exchange yet');
  await act(async () =>
    became.set([{ market: 'BTC-PERP', at: Date.now(), review: 'one', words: 'It never reached the exchange.', reached: false }]),
  );
  expect(box.querySelector('.p-sent')!.textContent).toContain('It never reached the exchange.');
});
