// @vitest-environment happy-dom
/** An order that the exchange itself works off over time, on the desk, the phone and Home. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../../../live/cell';
import type { Known, Market, Order, OverTime, Plug, Position, Quote, Spread } from '../../../plug';
import { asked, useAskedTime } from '../../glass/asked';
import { useKept } from '../../columns/kept';
import { soon, useSoonLines } from '../../columns/home';
import { SpreadRows } from '../../columns/spread';
import { Engine, Shell } from '../core';
import { TicketLink } from '../Link';
import { Ledger } from './Ledger';

// The line above a list belongs to the desk's boxes, which don't stand here.
vi.mock('../after', async (real) => ({ ...(await real<object>()), AfterLine: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const AT = Date.parse('2027-01-01T06:00:00Z');
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: AT });
const RUNS: OverTime = {
  id: '7',
  market: 'BTC-PERP',
  side: 'buy',
  size: '12000.5',
  filled: '1200.25',
  closesOnly: false,
  ends: AT + 12 * 60_000,
  startsAt: null,
};
const account = (overTime: Known<readonly OverTime[]>, orders: Known<readonly Order[]> = known([])) =>
  partial<Plug>({
    mode: 'test',
    who: cell(known({ as: 'person' as const, name: 'TEST', blocked: null })),
    markets: cell(known([partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', open: true, priceStep: () => '1' })])),
    quotes: cell(known({})),
    quote: () => cell(known(partial<Quote>({ mark: '50000', last: '50000' }))),
    candles: () => ({ ...cell(known([])), older: async () => false }),
    orders: cell(orders),
    positions: cell(known([] as readonly Position[])),
    account: cell(known({})) as never,
    overTime: cell(overTime),
  });
let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => act(async () => root.unmount()));
async function shown(plug: Plug, what: React.ReactNode): Promise<string> {
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: 'BTC-PERP', at: () => {}, go: () => {}, popup: () => {}, review: () => {} } as never}>
          <TicketLink>{what}</TicketLink>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  await act(async () => void (await vi.dynamicImportSettled()));
  return document.body.textContent!;
}
const UNREAD: Known<never> = { is: 'unknown', why: 'TEST' };

// Catches: a size that is cut, rounded or swapped with what is done, on the screen where somebody asks why their position changes.
test('the desk, the phone and Home say market, side, size in all, how much is done and when it ends', async () => {
  const plug = account(known([RUNS]));
  const desk = await shown(plug, <Ledger type="Open orders" />);
  expect(desk).toContain('BTC · Buy TWAP10,800.25 left · 1,200.25 of 12,000.5 filledEnds 06:12 · ~12 min left');
  expect(document.querySelector('.tally')?.textContent).toBe('1');
  expect(await shown(plug, <SpreadRows plug={plug} />)).toContain('10,800.25 left · 1,200.25 of 12,000.5 filled');
  expect(soon(plug)).toMatchObject([{ name: 'Buy BTC TWAP · 10,800.25 left · 1,200.25 of 12,000.5 filled', until: RUNS.ends }]);
});
// Catches: a long one whose pieces the exchange no longer has, drawn as if nothing of it were done.
test('where nobody knows what is done it says so', async () => {
  const plug = account(known([{ ...RUNS, filled: null }]));
  expect(await shown(plug, <Ledger type="Open orders" />)).toContain('BTC · Buy TWAP12,000.5 · filled unknownEnds');
  expect(soon(plug)).toMatchObject([{ name: 'Buy BTC TWAP · 12,000.5 · filled unknown' }]);
});
// Catches: "no open orders" while one may be running that nobody could read.
test('where it can’t be read every list says so, and none of them says that there is none', async () => {
  const plug = account(UNREAD);
  const desk = await shown(plug, <Ledger type="Open orders" />);
  expect(desk).toContain('TWAP orders couldn’t be read. One may be running.');
  expect(document.querySelector('.tally')?.textContent).toBe('');
  expect(soon(plug).map((x) => x.name)).toEqual(['TWAP orders couldn’t be read']);
});
// Catches: the own order of whoever looks at somebody else's account, drawn among that one's.
test('an account that is only looked at shows none of the person’s own', async () => {
  const plug = { ...account(known([RUNS])), borrowed: {} as never };
  expect(await shown(plug, <SpreadRows plug={plug} />)).toBe('');
});

// Catches: the dock keeps an empty answer, or the previous fill, until somebody types again.
test.each(['my orders', 'what do i have open'])('%s changes when only the exchange schedule changes', async (text) => {
  const overTime = cell<readonly OverTime[]>();
  const plug = { ...account(known([])), holdings: cell(known([])), overTime };
  function Question() {
    const current = useAskedTime(plug, text);
    const answer = useKept([current], () => asked(plug, text, false));
    return <output>{[answer?.title, answer?.foot, answer?.lines[0]?.text].join(' ')}</output>;
  }
  expect(await shown(plug, <Question />)).toContain('TWAP orders are still being read');
  act(() => overTime.set(known([RUNS])));
  expect(document.body.textContent).toContain('10,800.25 left');
  act(() => overTime.set(known([{ ...RUNS, filled: '1200.26' }])));
  expect(document.body.textContent).toContain('10,800.24 left');
  act(() => overTime.set(UNREAD));
  expect(document.body.textContent).toContain('TWAP orders couldn’t be read');
});

// Catches: a disconnected schedule presented as live, counted as open, or used to rule an order out.
test('last read stays visible without a countdown or a current count', async () => {
  const plug = account({ is: 'old', at: AT, value: [RUNS] });
  const desk = await shown(plug, <Ledger type="Open orders" />);
  expect(desk).toContain('Last read · BTC · Buy TWAP10,800.25 left');
  expect(desk).not.toContain('min left');
  expect(document.querySelector('.tally')?.textContent).toBe('');
  expect(soon(plug)[0]?.name).toContain('Last read · Buy BTC TWAP · 10,800.25 left');
  expect(soon(plug)[0]?.until).toBeUndefined();
  const empty = account({ is: 'old', at: AT, value: [] });
  expect(soon(empty)[0]?.name).toBe('TWAP orders are being checked');
  expect(await shown(empty, <Ledger type="Open orders" />)).toContain('TWAP orders are being checked');
});

// Catches: the last decimal of a partial fill or the trigger lost between Home, orders and Search.
test('all three show the same remainder and restrictions', async () => {
  const one = {
    ...RUNS,
    size: '1',
    filled: '0.999999999999999999',
    closesOnly: true,
    ends: null,
    startsAt: { above: false, price: '45123.25' },
  };
  const plug = { ...account(known([one])), holdings: cell(known([])) };
  const answer = asked(plug, 'my orders', false)!.lines[0]!;
  const home = soon(plug)[0]!;
  expect(home.at).toBe('45123.25');
  const list = await shown(plug, <SpreadRows plug={plug} />);
  for (const text of [list, answer.words]) expect(text).toContain('Starts below 45,123.25');
  for (const text of [home.name, list, answer.words + answer.text]) {
    expect(text).toContain('0.000000000000000001 left · 0.999999999999999999 of 1 filled');
    expect(text).toContain('Starts below');
    expect(text).toContain('Reduce only');
  }
});

// Catches: Search saying nothing waits while an in-app spread still trades, or leaving a previous fill on Home.
test.each(['my orders', 'what do i have open'])('%s follows in-app spreads independently of exchange orders', async (text) => {
  const orders = cell<readonly Spread[]>();
  const row = partial<Spread>({ id: RUNS.id, symbol: RUNS.market, status: 'active', side: 'buy', totalQty: '1', filled: '0.25' });
  const plug = { ...account(known([])), holdings: cell(known([])), spreads: { orders, change: async () => true } };
  function Question() {
    const current = useAskedTime(plug, text);
    const answer = useKept([current], () => asked(plug, text, false));
    return <output>{[answer?.title, answer?.foot, ...answer!.lines.map((line) => line.words + ' ' + line.text)].join(' ')}</output>;
  }
  expect(await shown(plug, <Question />)).toContain('Spread orders are still being read');
  act(() => orders.set(known([row, { ...row, filled: '1' }, { ...row, status: 'failed' }])));
  expect(document.body.textContent).toContain('1 order');
  expect(document.body.textContent).toContain('Buy BTC spread 0.75 left');
  act(() => orders.set(known([{ ...row, filled: '0.999999999999999999', paused: true }])));
  for (const words of [document.body.textContent!, soon(plug)[0]!.name]) {
    expect(words).toContain('0.000000000000000001 left');
    expect(words).toContain('Paused');
  }
  const both = { ...plug, overTime: cell(known([RUNS])) };
  expect(asked(both, text, false)!.title).toContain('2 orders');
  const incomplete = asked({ ...plug, positions: cell(UNREAD), orders: cell(UNREAD) }, text, false)!;
  expect(incomplete.lines[0]?.words).toContain('Buy BTC spread');
  expect(incomplete.foot).toContain('orders can’t be read');
  expect(new Set(soon(both).map((x) => x.id)).size).toBe(2);
  for (const hidden of [{ borrowed: {} as never }, { replayAt: AT }]) {
    expect(soon({ ...both, ...hidden })).toEqual([]);
    expect(asked({ ...both, ...hidden }, text, false)!.lines).toEqual([]);
  }
  act(() => orders.set({ is: 'old', at: AT, value: [row] }));
  expect(document.body.textContent).toContain('Spread orders are being checked');
  expect(document.body.textContent).not.toContain('0.75 left');
  expect(soon(plug)[0]?.name).toContain('Last read · Buy BTC spread');
  act(() => orders.set(UNREAD));
  expect(document.body.textContent).toContain('Spread orders couldn’t be read');
  expect(soon(plug)[0]?.name).toContain('Spread orders couldn’t be read');
});

// Catches: a full Search answer crowding out the only order that can still fill after a close.
test('both answers keep a place per schedule and count only the lists that have reconnected', () => {
  const orders = cell<readonly Spread[]>();
  const row = partial<Spread>({ id: RUNS.id, symbol: RUNS.market, status: 'active', side: 'buy', totalQty: '1', filled: '0.25' });
  const many = Array.from({ length: 9 }, (_, i) => ({ ...RUNS, id: String(i) }));
  const plug = { ...account(known(many)), holdings: cell(known([])), spreads: { orders, change: async () => true } };
  for (const text of ['my orders', 'what do i have open']) {
    const answer = () => asked(plug, text, false)!;
    orders.set({ is: 'old', at: AT, value: [row] });
    expect(soon(plug).some((x) => x.name.includes('Last read · Buy BTC spread'))).toBe(true);
    expect(answer().title).toContain('9 orders');
    expect(answer().foot).toContain('Spread orders are being checked');
    orders.set(UNREAD);
    expect(answer().foot).toContain('Spread orders couldn’t be read');
    orders.set(known([{ ...row, filled: '0.5' }]));
    expect(answer().title).toContain('10 orders');
    expect(answer().lines).toHaveLength(6);
    expect(answer().lines.map((x) => x.words)).toContain('5 more TWAP orders');
    expect(answer().lines.at(-1)?.text).toContain('0.5 left');
    expect(soon(plug)).toHaveLength(10);
  }
});

// Catches: Home reopening before the exchange has enabled spreads, then missing fills until another page reads them.
test('an open Home and Search follow a schedule that becomes available after sign-in', async () => {
  const orders = cell<readonly Spread[]>();
  const plug = { ...account(known([])), holdings: cell(known([])) };
  function Home() {
    useSoonLines(plug);
    return <output>{soon(plug)[0]?.name}</output>;
  }
  function Question() {
    const current = useAskedTime(plug, 'my orders');
    const answer = useKept([current], () => asked(plug, 'my orders', false));
    return <output>{answer?.lines[0]?.text}</output>;
  }
  const view = () =>
    shown(
      plug,
      <>
        <Home />
        <Question />
      </>,
    );
  await view();
  plug.spreads = { orders, change: async () => true };
  await view();
  act(() =>
    orders.set(known([partial<Spread>({ id: '7', symbol: RUNS.market, status: 'active', side: 'buy', totalQty: '1', filled: '0.25' })])),
  );
  expect([...document.querySelectorAll('output')].map((el) => el.textContent)).toEqual([
    expect.stringContaining('0.75 left'),
    expect.stringContaining('0.75 left'),
  ]);
});
