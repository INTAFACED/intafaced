// @vitest-environment happy-dom
/** The desk stands on what it knew at the last visit until the newest is read. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Account, Known, Live, Plug, Position } from '../../../plug';
import { Engine, Shell, useFeed, useLast, usePlug } from '../core';
import { LastPositions } from './LastPositions';
import { Wallet } from './Markets';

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

function Positions() {
  const p = usePlug(),
    last = useLast(useFeed(p.positions), p.seen?.positions);
  return last ? <LastPositions rows={last.value} /> : <p>the newest</p>;
}
let root: Root;
const draw = async (now: Known<Account>, positions: Known<readonly Position[]>, mode: Plug['mode'] = 'test') => {
  const plug = partial<Plug>({
    mode,
    who: known({ as: 'person', name: 'TEST', blocked: null }),
    markets: known([]),
    account: live(now),
    positions: live(positions),
    worth: () => known([]),
    change: () => live({ is: 'loading' }),
    seen: partial<NonNullable<Plug['seen']>>({
      account: live({ is: 'old', value: account('9000'), at: AT }),
      positions: live({ is: 'old', value: [btc], at: AT }),
    }),
  });
  const shell = { popup: () => {}, go: () => {}, market: 'ETH-PERP' } as never;
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Wallet />
          <Positions />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  return document.body.textContent!;
};
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

// Catches: "Loading…" in the place of a balance and of open positions that were known a moment before the reload (25 Dec 2026).
test('the last balance and positions stand with their time, and nothing on them can close a trade', async () => {
  for (const waits of [{ is: 'loading' }, { is: 'unknown', why: 'It could not be read.' }] as const) {
    const said = await draw(waits, waits);
    expect(said).toContain('$9,000.00As of ');
    expect(said).toContain('▲ Long 1×0.03 BTC$1,496.28');
    expect([...document.querySelectorAll('.openPositions button')].map((one) => one.className)).toEqual(['marketLink']);
  }
});
test('the newest takes their place, also when nothing is open any more', async () => {
  const said = await draw({ is: 'known', value: account('8000'), at: Date.now() }, { is: 'known', value: [], at: Date.now() });
  expect(said).toContain('$8,000.00');
  expect(said).not.toContain('9,000');
  expect(said).toContain('the newest');
});
// Catches: one's own balance on the account of somebody else.
test('a public account never shows one’s own last figures', async () => {
  expect(await draw({ is: 'loading' }, { is: 'loading' }, 'watching')).not.toMatch(/9,000|1,496/);
});
