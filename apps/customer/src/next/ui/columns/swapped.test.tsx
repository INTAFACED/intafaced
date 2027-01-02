// @vitest-environment happy-dom
/** A coin bought or sold: its line, its page and its receipt tell the same arrival, from the exchange's own fills. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { VenueFill } from '../../../features/trade/plain';
import { activityOf, rowsOf } from '../../live/money/activity.ts';
import { fill, none, NOW } from '../../live/money/month.testkit.ts';
import { movedOf } from '../../live/money/moved.ts';
import { recordsOf } from '../../live/orders/record.ts';
import type { Live, Market, Plug } from '../../plug.ts';
import type { Activity, Line, Money } from '../../plug/money.ts';
import { LineIs as LineOnMac } from '../glass/stage-lists.tsx';
import { swapped } from './home.tsx';
import { HouseIs, type House } from './kit.tsx';
import { LineIs as LineOnPhone } from './lists.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 1 } as const;
    return { read: () => now, watch: () => () => undefined };
  };
let box: HTMLElement, root: Root;
beforeEach(() => {
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

const MARKET = 'HYPE-USDC',
  took = (id: string, order: string, side: 'buy' | 'sell', amount: string, price: string, fees: [string, string, string]): VenueFill => ({
    ...fill(MARKET, side, amount, price, 1, null, fees[0]),
    fillId: id,
    venueClientOrderId: order,
    builderFee: fees[1],
    feeAsset: fees[2],
  });
function told(fills: readonly VenueFill[]): { plug(records: boolean): Plug; lines: readonly Line[] } {
  const orders = new Map(fills.map((one) => [one.fillId, one.venueClientOrderId!])),
    { lines } = activityOf(
      rowsOf(movedOf({ ...none, fills }), () => null, [], orders),
      {},
      10,
      [],
      NOW,
    ),
    markets = live([partial<Market>({ id: MARKET, kind: 'spot', base: 'HYPE', name: 'HYPE', priceStep: () => '0.001' })]),
    activity = (ask?: { id?: string }) =>
      Object.assign(live(partial<Activity>({ lines: lines.filter((l) => !ask?.id || l.id === ask.id) })), { older: async () => false });
  return {
    lines,
    plug: (records) =>
      partial<Plug>({
        markets,
        money: partial<Money>({ activity }),
        records: live(records ? recordsOf(fills, [], () => null) : []),
        events: live([]),
        holdings: live([]),
        positions: live([]),
        trades: live([]),
        orders: live([]),
      }),
  };
}
const draw = (plug: Plug, page: JSX.Element): string => {
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>{page}</HouseIs.Provider>));
  return box.textContent ?? '';
};

// Catches: "2.87 HYPE → $197.22" over a receipt of $197.06, and "→ 2.88 HYPE" where 2.877984 arrived: the trade before its fee, told as what came (#18750).
test.each<[string, VenueFill[], string, string]>([
  ['a sale', [took('a', '0xa', 'sell', '2.87', '68.717', ['0.138052', '0.00986', 'USDC'])], '2.87 HYPE → $197.06', '$197.06'],
  ['a second sale', [took('b', '0xb', 'sell', '1.44', '68.85', ['0.0694', '0.004957', 'USDC'])], '1.44 HYPE → $99.06', '$99.06'],
  ['a buy', [took('c', '0xc', 'buy', '2.88', '68.9', ['0.002016', '0', 'HYPE'])], '$198.43 → 2.877984 HYPE', '2.877984 HYPE'],
  [
    'a sale that filled in two parts',
    [
      took('d', '0xd', 'sell', '1', '68.85', ['0.048195', '0.003442', 'USDC']),
      took('e', '0xd', 'sell', '0.44', '68.85', ['0.021205', '0.001515', 'USDC']),
    ],
    '1.44 HYPE → $99.06',
    '$99.06',
  ],
  // Such a fee is paid beside it, so all of it arrived.
  [
    'a sale with its fee in another coin',
    [took('f', '0xf', 'sell', '1.44', '68.85', ['0.01', '0', 'PURR'])],
    '1.44 HYPE → $99.14',
    '$99.14',
  ],
])('the line of %s says what arrived after the fee, as its page and its receipt do', (_, fills, row, came) => {
  const { plug, lines } = told(fills);
  expect(lines).toHaveLength(1);
  expect(swapped(plug(true), lines[0]!)).toBe(row);
  // With the exchange's record of the order, and long after, when only the line is left.
  for (const records of [true, false])
    for (const page of [<LineOnPhone key="phone" id={lines[0]!.id} />, <LineOnMac key="mac" id={lines[0]!.id} />])
      expect(draw(plug(records), page)).toContain(came);
});

// Catches: an arrival written over a fee that nobody could read, as if there had been none.
test('a line that can’t say what arrived names no arrival', () => {
  const { plug, lines } = told([took('a', '0xa', 'sell', '2.87', '68.717', ['0.138052', '0.00986', 'USDC'])]),
    { arrives, ...without } = lines[0]!;
  expect(arrives).toEqual({ amount: '197.069878', asset: 'USDC' });
  expect(swapped(plug(true), without)).toBeNull();
  expect(told([took('a', '0xa', 'sell', '2.87', '68.717', ['', '0', 'USDC'])]).lines[0]).not.toHaveProperty('arrives');
});

// Catches: "$14.00 → 0.00846346200534110…" on a phone, where the 18 digits of a trade on a network pushed the coin's name off the line.
test('a long amount leaves room for its coin on the line, and its page has every digit', () => {
  const { plug, lines } = told([took('a', '0xa', 'buy', '1', '14', ['0', '0', 'USDC'])]),
    long = { ...lines[0]!, arrives: { amount: '0.008463462005341103', asset: 'HYPE' } };
  expect(swapped(plug(true), long)).toBe('$14.00 → 0.00846346… HYPE');
});
