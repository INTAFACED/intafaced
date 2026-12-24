// @vitest-environment happy-dom
/** The Mac's receipt after an answer that was lost, and what the engine finds out about it later. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Draft, Hold, Known, Live, Market, OrderRecord, Outcome, Plug, Told } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { LostIs, Receipt } from './stage-sure.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
function cell<T>(value: T): Live<T> & { set(next: T): void } {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = { is: 'known', value: next, at: 0 };
      all.forEach((tell) => tell());
    },
  };
}
const SENT = 1_000;
let told: ReturnType<typeof cell<readonly Told[]>>, holds: ReturnType<typeof cell<readonly Hold[]>>, root: Root, box: HTMLElement;
const show = (draft: Draft, out: Outcome, more?: Partial<Plug>): void =>
  draw(<Receipt draft={draft} out={out} words="TEST" since={SENT} />, more);
const draw = (page: JSX.Element, more: Partial<Plug> = {}): void => {
  const plug = partial<Plug>({
    told,
    holds,
    positions: cell([]),
    markets: cell([]),
    dangers: cell([]),
    watchlist: cell([]),
    orders: cell([]),
    ...more,
  });
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{page}</HouseIs.Provider>));
};
beforeEach(() => {
  told = cell<readonly Told[]>([]);
  holds = cell<readonly Hold[]>([]);
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

test('a lost answer stands until the engine knows, and then its own sentence stands there', () => {
  holds.set([{ market: 'ETH-PERP', since: SENT } as Hold]);
  show(
    { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } as Draft,
    { result: 'unanswered', words: 'No answer came back.' } as Outcome,
  );
  expect(box.textContent).toContain('We are finding out');
  // what was said before this press is about another order
  act(() => told.set([{ market: 'ETH-PERP', at: SENT - 1, words: 'An older one went through.', reached: true }]));
  expect(box.textContent).not.toContain('An older one');
  act(() => {
    holds.set([]);
    told.set([{ market: 'ETH-PERP', at: SENT + 5, words: 'It never arrived. Nothing was sold.', reached: false }]);
  });
  expect(box.textContent).toContain('There is an answer now');
  expect(box.textContent).toContain('It never arrived. Nothing was sold.');
  expect(box.textContent).not.toContain('We are finding out');
});

// Catches: "It didn’t happen" over an order that may have gone through, when Home's line about it is opened.
test('the page behind that line on Home never says that an order without an answer failed', () => {
  holds.set([{ market: 'ETH-PERP', since: SENT } as Hold]);
  draw(<LostIs market="ETH-PERP" since={SENT} words="Something sent in ETH has no answer yet." />);
  expect(box.textContent).toContain('No answer yetWe are finding outSomething sent in ETH has no answer yet.');
  expect(box.textContent).not.toContain('It didn’t happen');
  act(() => {
    holds.set([]);
    told.set([
      { market: 'ETH-PERP', at: SENT + 5, words: 'It did arrive.', reached: true },
      { market: 'BTC-PERP', at: SENT + 6, words: 'Another one.', reached: true },
    ]);
  });
  expect(box.textContent).toContain('There is an answer now');
  expect(box.textContent).toContain('It did arrive.');
  expect(box.textContent).not.toContain('Another one.');
});

test('several orders of one press: one without an answer is no tick, and says when it has one', () => {
  const part = (market: string, state: string) => ({ market, state, words: `Close ${market}` });
  show(
    { do: 'close all' } as Draft,
    { result: 'accepted', filled: '0', parts: [part('BTC-PERP', 'done'), part('ETH-PERP', 'unanswered')] } as never,
  );
  expect(box.textContent).toContain('Not every answer is here yet');
  expect(box.textContent).toContain('no answer yet');
  act(() => told.set([{ market: 'ETH-PERP', at: SENT + 5, words: 'It arrived and is closed.', reached: true }]));
  expect(box.textContent).toContain('Every answer is here now');
  expect(box.textContent).toContain('It arrived and is closed.');
  expect(box.textContent).not.toContain('no answer yet');
});

// Catches: "$59.76", the size of what closed, large where the review had shown a loss of $0.18.
test('a close shows what the trade made after fees, and never its size in that place', () => {
  const records = cell<readonly OrderRecord[]>([]),
    draft = { do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' } as Draft,
    out = { result: 'accepted', filled: '0.99', price: '60.367', orders: ['0x1'], protected: false } as Outcome,
    figure = (): string => box.querySelector('.slip > strong')?.textContent ?? '';
  show(draft, out, { records, markets: cell([partial<Market>({ id: 'SOL-PERP', base: 'SOL', kind: 'perp', priceStep: () => '0.001' })]) });
  expect(figure()).toBe('');
  expect(box.textContent).toContain('What it madebeing read');
  act(() =>
    records.set([
      partial<OrderRecord>({
        id: '0x1',
        did: 'closed',
        size: '0.99',
        at: SENT,
        fee: { amount: '0.0598', asset: 'USDC' },
        brings: '-0.02',
        whole: '-0.151776',
      }),
    ]),
  );
  expect(figure()).toBe('−$0.15');
  for (const says of ['the whole trade, after fees', 'Worth$59.76', 'Fee$0.06', 'This close alone−$0.02'])
    expect(box.textContent).toContain(says);
});
