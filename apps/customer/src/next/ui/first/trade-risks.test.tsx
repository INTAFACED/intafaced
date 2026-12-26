// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Danger, Known, Order, Plug, Position } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import { useTradeNeeds } from './trade-risks.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const fresh = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const old = <T,>(value: T): Known<T> => ({ is: 'old', value, at: 1 });

function renderCalm(state: {
  positions: Known<readonly Position[]>;
  account?: Known<Account>;
  orders?: Known<readonly Order[]>;
  dangers?: Known<readonly Danger[]>;
}): boolean {
  const plug = partial<Plug>({
    positions: still(state.positions),
    account: still(state.account ?? fresh(partial<Account>({}))),
    orders: still(state.orders ?? fresh([])),
    dangers: still(state.dangers ?? fresh([])),
  });
  let got = false;
  function Probe() {
    const positions = known(plug.positions.read());
    got = useTradeNeeds([], positions).calm;
    return null;
  }
  const box = document.createElement('div');
  const root = createRoot(box);
  act(() => {
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Probe />
      </HouseIs.Provider>,
    );
  });
  act(() => root.unmount());
  return got;
}

// Catches: hiding `<Needs>` when positions are unread (`unknown` before wallet connects, or `loading`), which hid Make/Open/Choose your wallet and unread account notices (issue #18288).
it('keeps Needs mounted when positions are unread, blocks calm on stale empty or uncovered trades, and allows calm when fresh', () => {
  expect(renderCalm({ positions: { is: 'unknown', why: 'Connect a wallet to see it.' } })).toBe(true);
  expect(renderCalm({ positions: { is: 'loading' } })).toBe(true);
  expect(renderCalm({ positions: old([]) })).toBe(false);
  expect(renderCalm({ positions: fresh([]) })).toBe(true);

  const covered = partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '1',
    entry: '60000',
    mark: '60500',
    liquidation: '50000',
    guardsRead: 'known',
    stop: { orderId: 's1', trigger: '58000', result: '-2000', open: '-2000' },
  });
  expect(renderCalm({ positions: fresh([covered]) })).toBe(true);
  // A bare trade without a stop is never calm — Home must not say "You can leave it alone" even when one-line stays quiet under no_stop_prod_wd_liq.
  expect(renderCalm({ positions: fresh([{ ...covered, stop: null }]) })).toBe(false);
  expect(renderCalm({ positions: fresh([{ ...covered, guardsRead: 'old' }]) })).toBe(false);
  expect(renderCalm({ positions: old([covered]) })).toBe(false);
  expect(renderCalm({ positions: fresh([covered]), orders: { is: 'loading' } })).toBe(false);
});
