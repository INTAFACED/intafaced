// @vitest-environment happy-dom
/** The desk stands on what it knew at the last visit until the newest is read. TEST figures. */
import { act, Activity } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Known, Live, Order, Plug, Position } from '../../../plug';
import { DeskEntrance, Engine, Shell } from '../core';
import { Ledger } from './Ledger';
import { Wallet } from './Markets';

// The line above a list belongs to the desk's boxes, which don't stand here.
vi.mock('../after', async (real) => ({ ...(await real<object>()), AfterLine: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(now: Known<T>): Live<T> => ({ read: () => now, watch: () => () => {} });
const known = <T,>(value: T): Live<T> => live({ is: 'known', value, at: 0 });
const account = (sum: string) =>
  partial<Account>({ equity: sum, free: sum, inTrading: sum, marginUsed: '0', openProfit: '0', withdrawable: sum });
const AT = Date.now() - 5 * 60_000;
const btc = partial<Position>({
  market: 'BTC-PERP',
  side: 'long',
  size: '0.03',
  leverage: '1',
  entry: '49734',
  mark: '49876',
  value: '1496.28',
  profit: '4.26',
  share: '0.0028',
});

const bid = partial<Order>({
  id: 'TEST-1',
  market: 'BTC-PERP',
  side: 'buy',
  kind: 'limit',
  size: '0.02',
  filled: '0',
  price: '48000',
  trigger: null,
  closesOnly: false,
  at: AT,
});

let root: Root;
interface Now {
  account: Known<Account>;
  positions: Known<readonly Position[]>;
  orders: Known<readonly Order[]>;
}
const all = (one: { is: 'loading' } | { is: 'unknown'; why: string }): Now => ({ account: one, positions: one, orders: one });
const draw = async (now: Now, was = { positions: [btc], orders: [bid] }, mode: Plug['mode'] = 'test') => {
  const plug = partial<Plug>({
    mode,
    who: known({ as: 'person', name: 'TEST', blocked: null }),
    markets: known([]),
    account: live(now.account),
    positions: live(now.positions),
    orders: live(now.orders),
    worth: () => known([]),
    change: () => live({ is: 'loading' }),
    seen: partial<NonNullable<Plug['seen']>>({
      account: live({ is: 'old', value: account('9000'), at: AT }),
      positions: live({ is: 'old', value: was.positions, at: AT }),
      orders: live({ is: 'old', value: was.orders, at: AT }),
    }),
  });
  const shell = { popup: () => {}, go: () => {}, market: 'ETH-PERP' } as never;
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Wallet />
          <Ledger type="Positions" />
          <Ledger type="Open orders" />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const [wallet, positions, orders] = [...document.querySelectorAll('section')].map((one) => one.textContent!);
  return { wallet: wallet!, positions: positions!, orders: orders! };
};
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

const LOST = { is: 'unknown', why: 'The service could not be reached. Try again.' } as const;
const THEN = /As of \d{2}:\d{2}/;

// Catches: "Loading…" in the place of a balance and of open positions that were known a moment before the reload (25 Dec 2026), and a total of
// then beside positions and orders of which nothing is told (#18525).
test.each([{ is: 'loading' } as const, LOST])(
  'the last total, positions and orders all stand with their time, while the newest are $is',
  async (is) => {
    const { wallet, positions, orders } = await draw(all(is));
    expect(wallet).toMatch(/\$9,000\.00As of \d{2}:\d{2}/);
    expect(positions).toMatch(THEN);
    expect(positions).toContain('▲ Long 1×0.03 BTC$1,496.28');
    expect(orders).toMatch(THEN);
    expect(orders).toContain('▲ Buylimit48,000');
    // Nothing on a row of then closes, moves or cancels anything: it only leads to its market.
    expect(document.querySelectorAll('[data-last]')).toHaveLength(2);
    expect([...document.querySelectorAll('[data-last] :is(button, input)')].map((one) => one.textContent)).toEqual(['BTC▲ Long 1×', 'BTC']);
    expect(document.body.textContent).not.toMatch(/Close all|Cancel/);
  },
);
// Catches: a sum of the last visit that somebody takes for what they can use now.
test('what can be used for a new trade is never a figure of then', async () => {
  expect((await draw(all({ is: 'loading' }))).wallet).toMatch(/AvailableReading…Margin usedReading…/);
  const { wallet } = await draw(all(LOST));
  expect(wallet).toMatch(/AvailableCan’t be readMargin usedCan’t be read/);
  expect(wallet.match(/9,000/g)).toHaveLength(1);
});
// Catches: an account that can't be read and looks like an empty one.
test('nothing open at the last visit is told as what it was then', async () => {
  const { positions, orders } = await draw(all(LOST), { positions: [], orders: [] });
  expect(positions).toMatch(/As of \d{2}:\d{2}No positions then\. This can’t be read right now\./);
  expect(orders).toMatch(/No open orders then\. This can’t be read right now\./);
});
test('the newest takes their place, also when nothing is open any more', async () => {
  const at = Date.now();
  const { wallet, positions, orders } = await draw({
    account: { is: 'known', value: account('8000'), at },
    positions: { is: 'known', value: [], at },
    orders: { is: 'known', value: [], at },
  });
  expect(wallet).toContain('$8,000.00');
  expect(wallet + positions + orders).not.toMatch(/9,000|1,496|48,000|As of/);
  expect(document.querySelector('[data-last]')).toBeNull();
});
// Catches: one's own balance on the account of somebody else.
test('a public account never shows one’s own last figures', async () => {
  const { wallet, positions, orders } = await draw(all({ is: 'loading' }), undefined, 'watching');
  expect(wallet + positions + orders).not.toMatch(/9,000|1,496|48,000/);
});

// A return from Home flashed the last balance as current or pushed rows down by the height of the age label.
test('a visit waits for a fresh balance once and labels a late one, even on a retained desk', async () => {
  vi.useFakeTimers();
  const show = (is: 'old' | 'known', mode: 'visible' | 'hidden' = 'visible') => {
    const plug = partial<Plug>({
      mode: 'test',
      who: known({ as: 'person', name: 'TEST', blocked: null }),
      markets: known([]),
      account: live({ is, value: account(is === 'old' ? '9000' : '9100'), at: AT }),
      worth: () => known([]),
      change: () => live({ is: 'loading' }),
    });
    return act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ popup: () => {} } as never}>
            <Activity mode={mode}>
              <DeskEntrance>
                <Wallet />
              </DeskEntrance>
            </Activity>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  };
  try {
    await show('old');
    await act(async () => {
      vi.advanceTimersByTime(1999);
    });
    expect(document.body.textContent).not.toMatch(/9,000|old|Loading/);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(document.body.textContent).toMatch(/old.*9,000/);
    await show('old', 'hidden');
    await show('old');
    expect(document.body.textContent).not.toMatch(/9,000|old|Loading/);
    await show('known');
    expect(document.body.textContent).toContain('9,100');
    await show('old');
    expect(document.body.textContent).toMatch(/old.*9,000/);
  } finally {
    vi.useRealTimers();
  }
});
