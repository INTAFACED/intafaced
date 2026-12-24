// @vitest-environment happy-dom
/** The Mac's receipt after an answer that was lost, and what the engine finds out about it later. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Draft, Hold, Known, Live, Outcome, Plug, Told } from '../../plug.ts';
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
const show = (draft: Draft, out: Outcome): void => draw(<Receipt draft={draft} out={out} words="TEST" since={SENT} />);
const draw = (page: JSX.Element): void => {
  const plug = partial<Plug>({
    told,
    holds,
    positions: cell([]),
    markets: cell([]),
    dangers: cell([]),
    watchlist: cell([]),
    orders: cell([]),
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
