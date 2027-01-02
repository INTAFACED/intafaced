// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { clockTime } from '../../../shared/time.ts';
import { still } from '../../base/known.ts';
import { day, hour } from '../../base/locale.ts';
import type { Account, Danger, Known, Order, Plug, Position } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { isStanding, known, pressOf, type Need } from '../columns/trail.ts';
import { cell } from '../../live/cell.ts';
import { openVeil } from '../../base/veil.ts';
import type { DueBill, PaydayPlan } from '../../plug/payday.ts';
import type { PersonHere, Standing } from '../../plug/person.ts';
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

it('only an open account with a current missed bill gets a standing link to Account, until the decision is made', () => {
  const bill: DueBill = { id: 'one', name: 'Rent', amount: '800', dueAt: '2026-12-01', stage: 'reserved', pause: '123', receipt: null };
  const plan: PaydayPlan = { rule: null, moves: [], bills: [bill, { ...bill, id: 'two', name: 'Water', pause: 'paused' }] };
  const standing = cell(fresh(partial<Standing>({ is: 'frozen' })));
  const payPlan = cell(fresh(plan));
  const plug = partial<Plug>({
    positions: still(fresh([])),
    account: still(fresh(partial<Account>({}))),
    orders: still(fresh([])),
    dangers: still(fresh([])),
    person: partial<PersonHere>({ standing }),
    payPlan,
  });
  let rows: Need[] = [];
  function Probe() {
    rows = useTradeNeeds([], []).need;
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Probe />
      </HouseIs.Provider>,
    ),
  );
  try {
    expect(rows).toEqual([]);
    act(() => standing.set(fresh(partial<Standing>({ is: 'open' }))));
    expect(rows).toMatchObject([{ words: 'Rent', says: 'Unpaid during the freeze', act: 'Review' }]);
    expect(isStanding(rows[0]!)).toBe(true);
    expect(pressOf(plug, rows[0]!)).toEqual({ k: 'account' });
    let reveal = (): void => {};
    act(() => {
      reveal = openVeil({ read: () => true, watch: () => () => {} });
    });
    try {
      expect(rows[0]?.words).toBe('Bill');
    } finally {
      act(reveal);
    }
    act(() => payPlan.set(old(plan)));
    expect(rows).toEqual([]);
    act(() => payPlan.set(fresh(plan)));
    expect(rows).toHaveLength(1);
    for (const stage of ['cancelling', 'cancelled', 'paid'] as const) {
      act(() => payPlan.set(fresh({ ...plan, bills: [{ ...bill, stage }] })));
      expect(rows).toEqual([]);
    }
  } finally {
    act(() => root.unmount());
  }
});

// Catches: an owner who signed a refund, opens the app again at Home and reads nowhere that it still waits and when its time is over.
it('a refund that waits stands on Home with the time it ends, and opens its sale', async () => {
  const until = '2027-01-02T10:40:00.000Z',
    one = { back: 'b', payment: 'PAY', code: 'ABC123123123', amount: '12.5', until, final: false, from: '0x1', byItself: true },
    backsWait = cell(fresh([one])),
    leave = vi.fn(),
    plug = partial<Plug>({
      ...{ positions: still(fresh([])), account: still(fresh(partial<Account>({}))), orders: still(fresh([])), dangers: still(fresh([])) },
      backsWait,
    });
  let rows: Need[] = [];
  function Probe() {
    rows = useTradeNeeds([], []).need;
    return null;
  }
  const root = createRoot(document.createElement('div')),
    ends = clockTime(until);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, leave })}>
        <Probe />
      </HouseIs.Provider>,
    ),
  );
  try {
    expect(rows).toMatchObject([
      { words: 'Refund of $12.50 not sent yet', says: `Sends while the app is open, until ${ends}`, act: 'Review' },
    ]);
    expect(isStanding(rows[0]!)).toBe(true);
    rows[0]!.press!();
    expect(leave).toHaveBeenCalledWith({ room: 'more', part: 'get-paid/paid-ABC123123123.PAY' });
    // A wallet that they brought sends nothing without them.
    act(() => backsWait.set(fresh([{ ...one, byItself: false }])));
    expect(rows[0]!.says).toBe(`Send it once the sale is confirmed, until ${ends}`);
    act(() => backsWait.set(fresh([{ ...one, byItself: false, final: true }])));
    expect(rows[0]!.says).toBe(`Send it from your wallet until ${ends}`);
    act(() => backsWait.set(fresh([])));
    expect(rows).toEqual([]);
  } finally {
    act(() => root.unmount());
  }
});

// Catches: a seller whose sales somebody else turned to their own wallet, and who reads it nowhere but in a list; and one device that hides it on another.
it('another wallet for what they sell stands on Home until it was seen on this device, and opens where it is stopped', () => {
  const next = {
      id: 'ask-1',
      wallet: `0x${'b'.repeat(40)}`,
      own: true,
      askedAt: '2027-01-02T10:05:00.000Z',
      counts: '2027-01-03T10:05:00.000Z',
    },
    intoWaits = cell(fresh([next])),
    leave = vi.fn(),
    plug = partial<Plug>({
      ...{ positions: still(fresh([])), account: still(fresh(partial<Account>({}))), orders: still(fresh([])), dangers: still(fresh([])) },
      noticeScope: still(fresh('a-seller')),
      intoWaits,
    });
  let rows: Need[] = [];
  function Probe() {
    rows = useTradeNeeds([], []).need;
    return null;
  }
  const at = Date.parse(next.counts),
    root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, leave })}>
        <Probe />
      </HouseIs.Provider>,
    ),
  );
  try {
    expect(rows).toMatchObject([
      { words: 'Your sales go to another wallet', says: `0xbbbb…bbbb from ${day(at)}, ${hour(at)}`, act: 'Stop or go on' },
    ]);
    expect(isStanding(rows[0]!)).toBe(true);
    act(() => rows[0]!.press!());
    expect(leave).toHaveBeenCalledWith({ room: 'more', part: 'get-paid/into' });
    expect(rows).toEqual([]);
    // Another change is news again, until it is stopped or counts.
    act(() => intoWaits.set(fresh([{ ...next, id: 'ask-2' }])));
    expect(rows).toHaveLength(1);
    act(() => intoWaits.set(fresh([])));
    expect(rows).toEqual([]);
  } finally {
    act(() => root.unmount());
    localStorage.clear();
  }
});
