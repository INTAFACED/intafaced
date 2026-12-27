// @vitest-environment happy-dom
/** The two lines over the desk, pressed twice in a row. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Known, Live, Outcome, Plug, Reviewed, Who } from '../../../plug';
import { Engine, Shell } from '../core';
import { Review } from '../Review';

vi.mock('../parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 1_000_000 };
  return { read: () => known, watch: () => () => {} };
};
const quote = live({} as never),
  who = live<Who>({ as: 'visitor', name: null, blocked: null });
const send = vi.fn<Plug['send']>(),
  popup = vi.fn(),
  close = vi.fn();
const plug = partial<Plug>({
  mode: 'practice',
  who,
  account: live({}) as never,
  positions: live([]),
  orders: live([]),
  markets: live([]),
  holds: live([]),
  quote: () => quote,
  preview: () => ({ problems: [] }) as never,
  whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
  async review(draft) {
    const free = { equity: '10000', free: '9500', marginUsed: '500' };
    return partial<Reviewed>({
      id: 'one',
      draft,
      words: 'TEST',
      until: Date.now() + 30_000,
      preview: {
        size: '0.01',
        effect: 'opens',
        problems: [],
        price: '50000',
        worst: '50500',
        value: '500',
        fee: '0.25',
        liquidation: { before: null, after: null },
        before: free,
        after: free,
      } as never,
    });
  },
  send,
});
const buy: Draft = {
  do: 'open',
  kind: 'market',
  market: 'BTC-PERP',
  side: 'long',
  size: { in: 'quote', amount: '500' },
  stop: '49000',
  target: 'none',
};
const filled: Outcome = { result: 'accepted', filled: '0.01', price: '50000', orders: ['a'], protected: true };

let root: Root;
const last = () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].at(-1)!;
beforeEach(async () => {
  vi.useFakeTimers({
    now: 1_000_000,
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  for (const one of [send, popup, close]) one.mockReset();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ review: () => {}, popup, tell: () => {}, market: 'BTC-PERP' } as never}>
          <Review draft={buy} close={close} accepted={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  // A press that lands as the window opens was meant for what stood there before.
  await act(async () => vi.advanceTimersByTime(1_000));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

// Catches: the second click of a double click that sends the order again, or presses what stands where "Place order" stood.
test('a double click on Place order is one order, and nothing after it', async () => {
  send.mockResolvedValue(filled);
  expect(last().textContent).toContain('Place order');
  await act(async () => last().click());
  expect(document.querySelector('.glassReceipt')?.textContent).toContain('Bought 0.01 BTC');
  await act(async () => vi.advanceTimersByTime(250));
  await act(async () => last().click());
  expect(send).toHaveBeenCalledTimes(1);
  expect([close.mock.calls, popup.mock.calls]).toEqual([[], []]);
  // Read by then: a press now is meant.
  await act(async () => vi.advanceTimersByTime(600));
  await act(async () => last().click());
  expect(close).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

// Catches: two clicks before the exchange has answered at all.
test('two clicks before the answer are one order', async () => {
  let answer: (out: Outcome) => void = () => {};
  send.mockReturnValue(new Promise((done) => (answer = done)));
  const button = last();
  await act(async () => {
    button.click();
    button.click();
  });
  await act(async () => last().click());
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => answer(filled));
  expect(send).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});

// Catches: a refused order, told as if it had been bought.
test('an order that was refused isn’t told as one', async () => {
  send.mockResolvedValue({ result: 'refused', code: 'x', words: 'No price now.' });
  await act(async () => last().click());
  expect(document.querySelector('.glassReceipt')).toBeNull();
  expect(document.querySelector('dialog')!.textContent).toContain('No price now.');
});
