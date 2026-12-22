// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { createTagRail, TagRailContext, type ChartHost, type TagRail } from '../../../charts';
import { TestSessionProvider } from '../../../session';
import type { OrderIntent, VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import type { ActionResult } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { ChartOrders } from './ChartOrders';
import { DeskViewProvider } from './desk-view';
import { fakeHost } from './exit-lines-host.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const CLIENT_ID = '0x000000000000000000000000000000ab';
const status = {
  venue: { id: 'test', displayName: 'TEST venue' },
  replacesCarryBuilderFee: false,
  replacedOrdersPostOnly: true,
  cancelsPerAction: 20,
} as VenueUp;
const session = {
  userId: 'u-1',
  api: { rest: async () => ({ ok: true, data: { orderProtectionBps: 1000 } }) },
};
const run = vi.fn();
const openOrders = vi.fn();
const orderByClientId = vi.fn();
const toTicket = vi.fn();
const focusSize = vi.fn();
const read = <T,>(value: T) => ({ ok: true, data: { value, asOf: null } });
const preview = async (_owner: string, intent: OrderIntent) =>
  read({
    lock: { amount: intent.amount, asset: 'USDC' },
    role: 'maker',
    venueFee: { known: true, value: { amount: '1', asset: 'USDC' } },
    builderFee: { known: true, value: { amount: '1', asset: 'USDC' } },
  });
const api = { preview, openOrders, orderByClientId, trades: async () => read([{ price: '2950' }]) };

let root: Root;
let rail: TagRail;
let market: VenueMarket;
let resting: VenueOrder;
let chart: ReturnType<typeof fakeHost>;

const outcome = (of: object): ActionResult =>
  ({ kind: 'outcome', outcome: { definite: true, accepted: true, ...of }, reused: false, clientOrderId: CLIENT_ID, nonce: '1' }) as never;
const cancelled = () => outcome({ legs: [{ definite: true, accepted: true, order: { ...resting, status: 'canceled' } }] });
const placedAt = (price: string) =>
  outcome({ order: { ...resting, price, venueClientOrderId: '0xnew', locked: '1', lockedAsset: 'USDC' } });
const rests = (order: VenueOrder | null) => {
  openOrders.mockResolvedValue(read(order ? [order] : []));
  orderByClientId.mockResolvedValue(read({ ...resting, status: 'canceled' }));
};

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00.000Z') });
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  market = { ...recorded.markets.find((m) => m.kind === 'perpetual')!, tickSize: '0.1', lotSize: '0.1', status: 'trading' };
  resting = {
    ...recorded.orders[0]!,
    type: 'limit',
    trigger: null,
    symbol: market.symbol,
    side: 'buy',
    timeInForce: 'GTC',
    price: '2900',
    amount: '3',
    remaining: '2',
    filled: '1',
    status: 'partially_filled',
    reduceOnly: true,
    venueClientOrderId: CLIENT_ID,
  };
  run.mockReset().mockImplementation(async (intent: VenueIntent) => (intent.kind === 'cancel_orders' ? cancelled() : placedAt('2920')));
  toTicket.mockReset().mockReturnValue(true);
  focusSize.mockReset();
  rests(resting);
  const page = document.createElement('div');
  document.body.append(page);
  root = createRoot(page);
  rail = createTagRail();
  chart = fakeHost();
  chart.element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 2400, right: 800, bottom: 2400 }) as DOMRect;
  chart.element.setPointerCapture = () => undefined;
  rail.holdPlace({ host: { ...chart, symbol: market.symbol } as ChartHost, last: () => '2950' });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  sessionStorage.clear();
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async (orders: VenueOrder[] = [resting]) => {
  act(() =>
    root.render(
      <TestSessionProvider value={session}>
        <TestVenueProvider api={api} actions={{ run }}>
          <DeskViewProvider value={{ hideBalances: false }}>
            <TagRailContext.Provider value={rail}>
              <ChartOrders
                market={market}
                markets={[market]}
                status={status}
                owner={OWNER}
                orders={orders}
                toTicket={toTicket}
                focusSize={focusSize}
                onChanged={vi.fn()}
              />
            </TagRailContext.Provider>
          </DeskViewProvider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  await pass(10);
};
const words = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
const press = async (testId: string) => {
  await act(async () => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!.click());
  await pass(10);
};
const confirm = async () => {
  await pass(700);
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Confirm')!.click());
  await pass(10);
};
const at = (kind: string, price: number, button = 0) =>
  act(
    async () =>
      void chart.element.dispatchEvent(
        new PointerEvent(kind, {
          bubbles: true,
          cancelable: true,
          clientX: 100,
          clientY: 4000 - price,
          pointerId: 1,
          pointerType: 'mouse',
          button,
        }),
      ),
  );
const dragTo = async (price: number) => {
  await at('pointerdown', 2900);
  await at('pointermove', price);
  await at('pointerup', price);
  await pass(10);
};
const sent = () => run.mock.calls.map(([intent]) => intent as VenueIntent);

// Catches: a moved order placed at its first size after part of it filled, without its reduce-only mark, or before the old one is known to be cancelled: each would leave more on the venue than the trader reviewed.
it('a dragged order is reviewed, cancelled, read back, then placed once at what is left of it', async () => {
  await show();
  await dragTo(2920);
  expect(words('chart-move-review')).toContain('2,900');
  expect(run).not.toHaveBeenCalled();
  await confirm();
  expect(sent()).toMatchObject([
    { kind: 'cancel_orders', orders: [{ symbol: market.symbol, venueClientOrderId: CLIENT_ID }] },
    { kind: 'place_order', side: 'buy', price: '2920.0', amount: '2', reduceOnly: true },
  ]);
  expect(words('chart-orders-note')).toContain('2,920');
});

// Catches: the new order placed although the old one could not be cancelled, or filled in the same moment, so the trader holds two.
it.each([
  ['refused the cancel', outcome({ legs: [{ definite: true, accepted: false, refusal: { code: 'unknown_order', detail: 'TEST gone' } }] })],
  ['gave no answer and the order still rests', { kind: 'unknown', clientOrderId: CLIENT_ID, nonce: null } as ActionResult],
])('nothing new is placed when the venue %s', async (_why, answer) => {
  run.mockResolvedValue(answer);
  orderByClientId.mockResolvedValue(read(resting));
  await show();
  await dragTo(2920);
  await confirm();
  expect(sent().map(({ kind }) => kind)).toEqual(['cancel_orders']);
  expect(document.querySelector('[data-testid="chart-orders-note"]')!.getAttribute('data-tone')).toBe('bad');
});

// Catches: a move whose new order was never answered sent again under a new key, which would place it twice.
it('asking again after a lost answer sends the same order under the same key', async () => {
  run.mockImplementation(async (intent: VenueIntent) =>
    intent.kind === 'cancel_orders' ? cancelled() : ({ kind: 'unknown', clientOrderId: CLIENT_ID, nonce: null } as ActionResult),
  );
  await show();
  await dragTo(2920);
  await confirm();
  await press('chart-move-again');
  const placed = sent().filter((intent) => intent.kind === 'place_order');
  expect(placed).toHaveLength(2);
  expect(placed[1]).toEqual(placed[0]);
  const keys = run.mock.calls.filter(([intent]) => (intent as VenueIntent).kind === 'cancel_orders').map(([, opts]) => opts.actionKey);
  expect(new Set(keys).size).toBe(1);
});

// Catches: an order that filled under the trader's hand placed a second time at the new price.
it('an order that is gone before it is let go sends nothing and says so', async () => {
  await show();
  await at('pointerdown', 2900);
  await at('pointermove', 2920);
  await show([]);
  expect(words('chart-orders-note')).toContain('no longer rests on the venue');
  await at('pointerup', 2920);
  await pass(10);
  expect(run).not.toHaveBeenCalled();
  expect(words('chart-move-review')).toBeNull();
});

// Catches: a cancel the venue refused shown as accepted, so the trader believes an order is gone that still rests or has filled.
it('one press cancels an order from the chart, and a refusal is said as one', async () => {
  run.mockResolvedValue(
    outcome({ legs: [{ definite: true, accepted: false, refusal: { code: 'unknown_order', detail: 'TEST was filled' } }] }),
  );
  await show();
  await at('pointerdown', 2900);
  await at('pointerup', 2900);
  await press('chart-order-cancel');
  expect(run).toHaveBeenCalledTimes(1);
  expect(words('chart-cancel-answer')).toContain('TEST was filled');
  expect(words('chart-cancel-answer')).not.toContain('accepted');
});

// Catches: an order started at a price on the chart that is sent without its review, or that takes the wrong side of the last price.
it('a right-click starts an order in the ticket at that price and sends nothing', async () => {
  await show();
  await act(
    async () =>
      void chart.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 1000 })),
  );
  await press('chart-start-sell');
  expect(toTicket).toHaveBeenCalledWith('sell', { price: '3000.0', size: '', review: false });
  expect(focusSize).toHaveBeenCalledTimes(1);
  expect(rail.orders!.start!.words('3000')).toBe('Start a sell at 3,000');
  expect(rail.orders!.start!.words('2900')).toBe('Start a buy at 2,900');
  expect(run).not.toHaveBeenCalled();
});
