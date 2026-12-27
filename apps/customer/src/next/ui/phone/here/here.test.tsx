// @vitest-environment happy-dom
/** The glass under the thumb: one order on a double tap, and an address that is read while they go on. TEST figures. */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Known, Live, Market, Outcome, Plug, Reviewed, Who } from '../../../plug.ts';
import type { CopyNow } from '../../../plug/copy.ts';
import type { Asset } from '../../../plug/markets.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { AskLine, OrderHere, type Lines } from './glass.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 1_000_000 };
  return { read: () => known, watch: () => () => {} };
};
const quote = live({ mark: '50000' } as never),
  send = vi.fn<Plug['send']>();
const plug = partial<Plug>({
  mode: 'practice',
  who: live<Who>({ as: 'visitor', name: null, blocked: null }),
  account: live({}) as never,
  positions: live([]),
  orders: live([]),
  markets: live([]),
  holds: live([]),
  quote: () => quote,
  book: () => quote as never,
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
const asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] }),
  market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', priceStep: () => '1' });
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
const ADDRESS = `0x${'ab'.repeat(20)}`;

let root: Root;
const show = (what: React.JSX.Element) =>
  act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{what}</HouseIs.Provider>));
const press = (words: string) =>
  act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === words && !b.disabled)?.click());
beforeEach(() => {
  vi.useFakeTimers({
    now: 1_000_000,
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  send.mockReset();
  document.body.innerHTML = '<div id="root"></div><div id="foot"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

// ---- the order
const cancel = vi.fn(),
  done = vi.fn<(lines: Lines) => void>();
async function order(): Promise<HTMLButtonElement> {
  for (const one of [cancel, done]) one.mockReset();
  const foot = document.getElementById('foot');
  await show(<OrderHere a={asset} m={market} p={null} draft={buy} at={0} foot={foot} cancel={cancel} done={done} />);
  return [...foot!.querySelectorAll('button')].at(-1)!;
}

// Catches: the second tap on "Review $500 buy" that sends the order it has just opened.
test('a tap that lands as the order opens sends nothing', async () => {
  const button = await order();
  await act(async () => button.click());
  expect(send).not.toHaveBeenCalled();
});

// Catches: a double tap on "Place order" that buys twice.
test('a double tap on Place order is one order', async () => {
  send.mockResolvedValue(filled);
  const button = await order();
  await act(async () => vi.advanceTimersByTime(1_000));
  expect(button.textContent).toContain('Place order');
  await act(async () => {
    button.click();
    button.click();
  });
  await act(async () => button.click());
  expect(send).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledTimes(1);
  expect(done.mock.calls[0]![0][0]).toContain('Bought 0.01 BTC');
});

// Catches: a refused order told as if it had been bought.
test('an order that was refused is never told as done', async () => {
  send.mockResolvedValue({ result: 'refused', code: 'x', words: 'No price now.' });
  const button = await order();
  await act(async () => vi.advanceTimersByTime(1_000));
  await act(async () => button.click());
  expect(send).toHaveBeenCalledTimes(1);
  expect(done).not.toHaveBeenCalled();
});

// ---- somebody's own trades
const drop = vi.fn();
let come: (now: CopyNow) => void, stand: (own: boolean) => void;
/** The page: the line leaves when they dismiss it, and also when their trades take its place. */
function Page() {
  const [own, put] = useState(false),
    [line, say] = useState(true);
  stand = put;
  return own ? (
    <p>Back to play money</p>
  ) : line ? (
    <AskLine
      read={() => new Promise((yes) => (come = yes))}
      arrived={() => own_}
      drop={drop}
      shut={() => say(false)}
      find={() => undefined}
    />
  ) : (
    <p>Long</p>
  );
}
let own_ = false;
const READ = { at: 'read' } as CopyNow;
async function ask() {
  drop.mockReset();
  own_ = false;
  await show(<Page />);
  await press('Open');
  const field = document.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, ADDRESS);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Open');
  expect(document.body.textContent).toContain('Reading 0xabab…abab');
}

// Catches: an account that arrived and was thrown out again, because the line that asked for it had left the page (27 Dec 2026).
test('an account that arrives stays, also when its past comes later', async () => {
  await ask();
  own_ = true;
  await act(async () => stand(true));
  await act(async () => come(READ));
  expect(drop).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Back to play money');
});

// Catches: an account that takes the place of what they are doing, long after they said no to waiting for it.
test('an account that arrives after they dismissed it is left again', async () => {
  await ask();
  await act(async () => vi.advanceTimersByTime(5_000));
  expect(document.body.textContent).toContain('Hyperliquid is slow to answer');
  await press('Dismiss');
  expect(document.body.textContent).toContain('Long');
  await act(async () => come(READ));
  expect(drop).toHaveBeenCalledTimes(1);
});
