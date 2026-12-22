// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OrderIntent, VenueMarket, VenueOrder } from '../../venue-api';
import type { ActionResult } from '../../venue/VenueKit';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskViewProvider } from '../futures/desk-view';
import { fakeHost } from '../futures/exit-lines-host.test-util';
import { VenueChartOrders } from './VenueChartOrders';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const CLIENT_ID = '0x000000000000000000000000000000ab';
const preview = vi.fn();
const openOrders = vi.fn();
const run = vi.fn();
const ownerValues = {
  compareCap: null,
  chartCountLimit: null,
  drawingCap: null,
  brushPointCap: null,
  delayedBoundarySeconds: null,
  staleAgeSeconds: null,
  renderBudgetMs: null,
  orderProtectionBps: 1000,
  queueFillWindowSeconds: null,
  dataClass: null,
};
const session = { userId: 'u-1', api: { rest: async () => ({ ok: true, data: ownerValues }) } };
const api = { preview, openOrders, trades: async () => ({ ok: true, data: { value: [{ price: '2950' }], asOf: null } }) };

let page: HTMLDivElement;
let root: Root;
let market: VenueMarket;
let resting: VenueOrder;
let chart: ReturnType<typeof fakeHost>;

const accepted = (order: Partial<VenueOrder>): ActionResult =>
  ({ kind: 'outcome', outcome: { definite: true, accepted: true, order }, reused: false, clientOrderId: CLIENT_ID, nonce: '1' }) as never;
const quoted = (fee: string) => async (_owner: string, intent: OrderIntent) => ({
  ok: true,
  data: {
    value: {
      lock: { amount: intent.amount, asset: 'USDC' },
      venueFee: { known: true, value: { amount: fee, asset: 'USDC' } },
      builderFee: { known: true, value: { amount: '0', asset: 'USDC' } },
    },
    asOf: null,
  },
});
const rests = (...orders: VenueOrder[]) => openOrders.mockResolvedValue({ ok: true, data: { value: orders, asOf: null } });

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00.000Z') });
  const recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  market = { ...recorded.markets.find((m) => m.kind === 'spot')!, tickSize: '0.1', lotSize: '0.1', status: 'trading' };
  const [recordedOrder] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).orders;
  if (!recordedOrder) throw new Error('the recording holds no resting order');
  resting = {
    ...recordedOrder,
    type: 'limit',
    trigger: null,
    symbol: market.symbol,
    side: 'buy',
    timeInForce: 'GTC',
    price: '2900',
    amount: '2',
    remaining: '2',
    filled: '0',
    status: 'open',
    reduceOnly: false,
    venueClientOrderId: CLIENT_ID,
    locked: '5800',
    lockedAsset: 'USDC',
  };
  preview.mockReset().mockImplementation(quoted('1'));
  run.mockReset().mockResolvedValue(accepted({ price: '2950', status: 'open', venueClientOrderId: CLIENT_ID }));
  rests(resting);
  page = document.createElement('div');
  document.body.append(page);
  root = createRoot(page);
  chart = { ...fakeHost(), tickSize: '0.1' };
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async () => {
  act(() =>
    root.render(
      <TestSessionProvider value={session}>
        <TestVenueProvider api={api}>
          <DeskViewProvider value={{ hideBalances: false }}>
            <VenueChartOrders
              host={chart}
              market={market}
              venueName="TEST Venue"
              movesPostOnly={false}
              owner={OWNER}
              openOrders={[resting]}
              run={run}
              resend={vi.fn()}
              onPlaced={vi.fn()}
              onChanged={vi.fn()}
            />
          </DeskViewProvider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  await pass(10);
};
const words = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const press = async (name: string) => {
  await act(async () => button(name).click());
  await pass(10);
};
const type = (label: string, value: string) =>
  act(() => {
    const input = [...document.querySelectorAll<HTMLInputElement>('form input')].find((i) => i.labels?.[0]?.textContent?.includes(label))!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const askToPlace = async () => {
  await press('Order on chart');
  type('Limit price', '2950');
  type('Amount', '1');
  await act(async () => void document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await pass(10);
};
const line = () => document.querySelector<HTMLElement>('[data-testid="chart-order-line"]')!;
const dragTo = async (price: number) => {
  line().setPointerCapture = () => undefined;
  const at = (kind: string, clientY: number) =>
    act(async () => void line().dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientY, pointerId: 1 })));
  await at('pointerdown', 4000 - 2900);
  await at('pointermove', 4000 - price);
  await at('pointerup', 4000 - price);
  await pass(10);
};

// Catches: a second press on Confirm sending a second order, and the venue's 34-character client id in the answer a person reads.
it('an order from the chart is sent once, as reviewed, and the answer names no code', async () => {
  await show();
  await askToPlace();
  expect(words('chart-order-review')).toContain('at 2,950, limit');
  expect(run).not.toHaveBeenCalled();
  await pass(700);
  await act(async () => {
    button('Confirm').click();
    button('Confirm').click();
  });
  await pass(10);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'buy', price: '2950', amount: '1' });
  expect(words('chart-trading-note')).toContain('rests on the venue.');
  expect(words('chart-trading-note')).not.toContain('0x');
});

// Catches: Confirm sending an order whose fee moved after the review was shown.
it('a fee that moved since the review is shown again before anything is sent', async () => {
  await show();
  await askToPlace();
  preview.mockImplementation(quoted('2'));
  await pass(700);
  await press('Confirm');
  expect(run).not.toHaveBeenCalled();
  expect(words('send-review-changed')).not.toBeNull();
  expect(words('chart-review-lock')).toContain('2 USDC');
  await pass(700);
  await press('Confirm');
  expect(run).toHaveBeenCalledTimes(1);
});

// Catches: a dragged order replaced at its old size after part of it filled, which would buy more than the person meant to.
it('a dragged order that partly filled since the review is shown again at what is left', async () => {
  await show();
  await dragTo(2920);
  expect(words('chart-move-review')).toContain('at 2,900 with the same order at 2,920');
  rests({ ...resting, remaining: '0.5', filled: '1.5', status: 'partially_filled' });
  await pass(700);
  await press('Confirm');
  expect(run).not.toHaveBeenCalled();
  expect(words('send-review-changed')).not.toBeNull();
  await pass(700);
  await press('Confirm');
  expect(run.mock.calls[0]![0]).toMatchObject({
    kind: 'replace_order',
    venueClientOrderId: CLIENT_ID,
    order: { amount: '0.5', price: '2920.0' },
  });
});

// Catches: an order that filled during the drag placed a second time at the new price.
it('a dragged order that is gone sends nothing and says so', async () => {
  await show();
  await dragTo(2920);
  rests();
  await pass(700);
  await press('Confirm');
  expect(run).not.toHaveBeenCalled();
  expect(words('chart-move-review')).toContain('no longer rests on the venue');
});

// Catches: a move without an answer called failed, so the trader places it again and holds two.
it('a move the venue never answered is said to be unknown', async () => {
  run.mockRejectedValue(new Error('TEST gone'));
  await show();
  await dragTo(2920);
  await pass(700);
  await press('Confirm');
  expect(words('chart-trading-note')).toContain('We couldn’t confirm the replacement');
});

// Catches: the chart maker's mark drawn over the start of an order's label.
it('an order label beside the chart’s logo starts after it, and any other keeps its place', async () => {
  const logo = document.createElement('a');
  logo.id = 'tv-attr-logo';
  chart.element.append(logo);
  const box = (top: number) => ({ left: 10, right: 45, top, bottom: top + 19, width: 35, height: 19, x: 10, y: top }) as DOMRect;
  logo.getBoundingClientRect = () => box(4000 - 2900 - 9);
  await show();
  expect(line().style.insetInlineStart).toBe('53px');
  act(() => root.unmount());
  root = createRoot(page);
  logo.getBoundingClientRect = () => box(1900);
  await show();
  expect(line().style.insetInlineStart).toBe('8px');
});
