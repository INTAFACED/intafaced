// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { still } from '../base/known.ts';
import type { Known, Live, Market, OrderRecord, Outcome, Plug, Trade } from '../plug.ts';
import type { Noted, Notes, TradeNote } from '../plug/notes.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Done } from './columns/sure.tsx';
import { LastTrade } from './desk/after/LastTrade.tsx';
import { TradeReceipt } from './desk/after/SaidWas.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Receipt } from './glass/stage-sure.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(first: T): Live<T> & { set(next: T): void } {
  let now: Known<T> = { is: 'known', value: first, at: 0 };
  const on = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      on.add(f);
      return () => void on.delete(f);
    },
    set: (value) => {
      now = { is: 'known', value, at: 0 };
      on.forEach((f) => f());
    },
  };
}
const MARKET = 'ETH-PERP',
  written: string[] = [],
  ended = (id: string, closedAt: number): Trade =>
    partial<Trade>({
      id,
      market: MARKET,
      side: 'long',
      size: '1',
      entry: '3000',
      exit: '3010',
      openedAt: closedAt - 60_000,
      closedAt,
      result: '9',
      ended: 'by hand',
      said: null,
    }),
  noted = (of: readonly TradeNote[] = []): Noted => ({
    whose: 'ann',
    of: new Map(of.map((one) => [one.trade, one])),
    planned: new Map(),
    setups: [],
  });
const plugOf = (trades: Live<readonly Trade[]>, notes = noted()): Plug =>
  partial<Plug>({
    mode: 'practice',
    told: still({ is: 'known', value: [], at: 0 }),
    holds: cell([]),
    who: still({ is: 'known', value: { as: 'person', name: 'ann' } as never, at: 0 }),
    trades,
    positions: cell([]),
    markets: cell([partial<Market>({ id: MARKET, base: 'ETH', kind: 'perp', priceStep: () => '0.1' })]),
    fills: cell([]),
    dangers: cell([]),
    watchlist: cell([]),
    orders: cell([]),
    quotes: cell({}),
    records: cell([
      partial<OrderRecord>({
        id: '0x1',
        did: 'closed',
        size: '1',
        price: '3010',
        at: now,
        fills: ['a'],
        fee: { amount: '1', asset: 'USDC' },
        brings: '10',
        whole: '9',
      }),
    ]),
    notes: partial<Notes>({
      read: cell(notes),
      write: (about) => {
        written.push(about.trade);
        return Promise.resolve({ ok: true });
      },
    }),
  });

let root: Root, box: HTMLElement, now: number;
beforeEach(() => {
  now = Date.now();
  written.length = 0;
  localStorage.clear();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const button = (words: string) => [...box.querySelectorAll('button')].find((x) => x.textContent?.includes(words));

// Catches: a receipt that says nothing of why, so that a trade is noted a week later or never; and one that writes it to another trade of that coin.
test.each([
  ['laptop', Receipt],
  ['phone', Done],
] as const)('the %s’s receipt takes the note of the trade it ended, once the exchange lists that one', async (_, Page) => {
  const trades = cell<readonly Trade[]>([ended('older', now - 3_600_000)]),
    sent: ComponentProps<typeof Page> = {
      draft: { do: 'close', market: MARKET, share: '1', kind: 'market' },
      out: { result: 'accepted', filled: '1', price: '3010', orders: ['0x1'], left: null, protected: false } as Outcome,
      words: 'TEST',
      since: now,
    };
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: plugOf(trades) })}>
        <Page {...sent} />
      </HouseIs.Provider>,
    ),
  );
  expect(button('Write why you took it')).toBeUndefined();
  act(() => trades.set([ended('this', now), ended('older', now - 3_600_000)]));
  act(() => button('Write why you took it')!.click());
  await act(async () => {
    const field = box.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'third test');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Save')!.click());
  expect(written).toEqual([`${MARKET}:${now - 60_000}`]);
});

// Catches: the same silence on the desk, whose line of the last trade is the only thing it says of a close; and one note under several trades.
test('the desk offers it in its line of the last trade and in the receipt, and shows what was planned', () => {
  const one = ended('this', now),
    note = partial<TradeNote>({ trade: `${MARKET}:${one.openedAt}`, market: MARKET, setup: 'Breakout', words: '', at: '1' }),
    show = (page: JSX.Element, trades: readonly Trade[], notes?: Noted) =>
      act(() =>
        root.render(
          <Engine.Provider value={plugOf(cell(trades), notes)} key={Math.random()}>
            <Shell.Provider value={{ market: MARKET, popup: () => {}, go: () => {} } as never}>{page}</Shell.Provider>
          </Engine.Provider>,
        ),
      ),
    says = () => box.querySelector('.noteWord')?.textContent;
  for (const page of [<LastTrade since={Date.now() - 2_000} key="line" open={() => {}} />, <TradeReceipt key="receipt" trade={one} />]) {
    show(page, [one]);
    expect(says()).toBe('Note');
    show(page, [one], noted([note]));
    expect(says()).toBe('Breakout');
  }
  show(<LastTrade since={Date.now() - 2_000} open={() => {}} />, [one, ended('beside', now)]);
  expect(box.textContent).toContain('1 more');
  expect(says()).toBeUndefined();
});
