// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtectionView, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { useOrderDrop } from '../futures/order-drop';
import { VenueCancelMany } from './VenueOrderChanges';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-22T00:00:00.000Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const MARKET = { symbol: 'ETH-PERP', kind: 'perpetual', baseAsset: 'ETH', quoteAsset: 'USDC' } as VenueMarket;
const STATUS = { venue: { id: 'test', displayName: 'TEST venue' }, cancelsPerAction: 20 } as VenueUp;
const LONG = { symbol: 'ETH-PERP', side: 'long', size: '0.3', markPrice: '2500' } as VenuePosition;
const buy = (id: string) =>
  ({
    symbol: 'ETH-PERP',
    venueClientOrderId: id,
    side: 'buy',
    price: '2400',
    remaining: '0.1',
    status: 'open',
    reduceOnly: false,
    trigger: null,
  }) as VenueOrder;
const stop = (id: string, remaining = '0.3') =>
  ({
    ...buy(id),
    side: 'sell',
    remaining,
    reduceOnly: true,
    trigger: { price: '2300', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  }) as VenueOrder;
const engineStop = {
  id: 'engine-1',
  restsOn: 'engine',
  status: 'armed',
  role: 'stop_loss',
  symbol: 'ETH-PERP',
  side: 'sell',
  quantity: '0.3',
} as ProtectionView;

const venue = { orders: [] as VenueOrder[], positions: [] as VenuePosition[], protections: [] as ProtectionView[], unread: false };
const answer = <T,>(value: T) =>
  Promise.resolve(
    venue.unread ? { ok: false, reason: 'error', code: 'test.unread', message: 'TEST unread' } : { ok: true, data: { asOf: ASOF, value } },
  );
const api = {
  openOrders: () => answer(venue.orders),
  positions: () => answer(venue.positions),
  protections: () => Promise.resolve({ ok: true, data: { protections: venue.protections } }),
};
const accepted = (count: number): ActionResult =>
  ({
    kind: 'outcome',
    reused: false,
    clientOrderId: null,
    nonce: '1',
    outcome: {
      definite: true,
      accepted: true,
      order: null,
      venueRef: null,
      legs: Array.from({ length: count }, () => ({ accepted: true })),
    },
  }) as never;
const run = vi.fn<RunAction>();
const send = vi.fn(() => Promise.resolve());

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: new Date(ASOF) });
  Object.assign(venue, { orders: [], positions: [LONG], protections: [], unread: false });
  run.mockReset().mockImplementation((intent) => Promise.resolve(accepted(intent.kind === 'cancel_orders' ? intent.orders.length : 0)));
  send.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function press(name: string) {
  await act(async () => void button(name)!.click());
  await pass(10);
}
async function confirm(name: string) {
  await pass(700);
  await press(name);
}
const warned = () => [...document.querySelectorAll('[data-testid="leaves-less-stop"]')].map((p) => p.textContent);
const sentIds = () =>
  run.mock.calls.map(([intent]) => (intent.kind === 'cancel_orders' ? intent.orders.map((o) => o.venueClientOrderId) : []));

function showMany(orders: VenueOrder[], most = 20) {
  venue.orders = orders;
  act(() =>
    root.render(
      <TestVenueProvider api={api}>
        <VenueCancelMany
          orders={orders}
          market={MARKET}
          markets={[MARKET]}
          status={{ ...STATUS, cancelsPerAction: most }}
          owner={OWNER}
          run={run}
          selected={orders.slice(0, 1)}
          onDone={() => {}}
          spotOnly={false}
        />
      </TestVenueProvider>,
    ),
  );
}

describe('cancelling many orders is one review of a fixed list', () => {
  // Catches: "Cancel all" taking the only stop off an open position without a word, with removesStop sent for every list.
  it('says plainly when the list holds the only stop on an open position, and asks the venue to take it off', async () => {
    showMany([buy('0x01'), stop('0x02')]);
    await press('Cancel all in ETH-PERP (2)');
    expect(warned()).toEqual(['This leaves your long position of 0.3 ETH with no stop.']);
    expect(run).not.toHaveBeenCalled();
    await confirm('Cancel 2 orders');
    expect(sentIds()).toEqual([['0x01', '0x02']]);
    expect(run.mock.calls[0]![1]).toMatchObject({ removesStop: true });
  });

  // Catches: every cancel sent with leave to remove a stop, which the venue then takes for an order that became one.
  it('warns of nothing, and never asks to take a stop off, when only ordinary orders go', async () => {
    showMany([buy('0x01'), buy('0x02')]);
    venue.orders = [...venue.orders];
    await press('Cancel all in ETH-PERP (2)');
    expect(warned()).toEqual([]);
    await confirm('Cancel 2 orders');
    expect(run.mock.calls[0]![1]).not.toHaveProperty('removesStop');
  });

  // Catches: an order placed after the review opened being cancelled along with the ones that were confirmed.
  it('cancels exactly the orders it showed, not one that arrived while it was open', async () => {
    showMany([buy('0x01'), buy('0x02')]);
    await press('Cancel all in ETH-PERP (2)');
    showMany([buy('0x01'), buy('0x02'), buy('0x03')]);
    await confirm('Cancel 2 orders');
    expect(sentIds()).toEqual([['0x01', '0x02']]);
  });

  // Catches: an order placed while the review stood open slipping into the list it cancels without a word.
  it('left open, it takes in an order that arrived meanwhile and says the list changed', async () => {
    showMany([buy('0x01')]);
    await press('Cancel all in ETH-PERP (1)');
    venue.orders = [buy('0x01'), buy('0x03')];
    await pass(31_000);
    expect(document.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
    await confirm('Cancel 2 orders');
    expect(sentIds()).toEqual([['0x01', '0x03']]);
  });

  // Catches: a list confirmed as harmless cancelling what has since become the only stop on a position.
  it('shows the list again when the position it leaves without a stop has changed since', async () => {
    venue.positions = [];
    showMany([stop('0x02')]);
    await press('Cancel all in ETH-PERP (1)');
    expect(warned()).toEqual([]);
    venue.positions = [LONG];
    await confirm('Cancel 1 order');
    expect(run).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
    expect(warned()).toEqual(['This leaves your long position of 0.3 ETH with no stop.']);
    await confirm('Cancel 1 order');
    expect(sentIds()).toEqual([['0x02']]);
  });

  // Catches: a failed read taken for an empty list, or a review that can't be tried again without closing it.
  it('cancels nothing when the orders cannot be read, and reads them again when asked', async () => {
    showMany([buy('0x01')]);
    venue.unread = true;
    await press('Cancel all in ETH-PERP (1)');
    expect(document.querySelector('[data-testid="venue-cancel-ask"]')?.textContent).toContain(
      'could not be read, so nothing was cancelled',
    );
    venue.unread = false;
    await press('Read them again');
    await confirm('Cancel 1 order');
    expect(sentIds()).toEqual([['0x01']]);
  });

  // Catches: a finished cancel that names its orders by venue id, under a title that still asks; a string is a string to the types.
  it('afterwards names each order by side, size and price, and counts what was cancelled', async () => {
    showMany([buy('0x01'), stop('0x02')]);
    await press('Cancel all in ETH-PERP (2)');
    await confirm('Cancel 2 orders');
    const said = document.querySelector('[data-testid="venue-cancel-ask"]')!.textContent ?? '';
    expect(said).toContain('2 orders cancelled');
    expect(said).toMatch(/Buy 0\.1 \S+ at 2,400: cancelled on the venue/);
    expect(said).toMatch(/Sell 0\.3 \S+ at 2,300: cancelled on the venue/);
    expect(said).not.toContain('0x0');
    expect(said).not.toContain('Cancel every open order');
  });

  // Catches: an unanswered cancel sent again under another key.
  it('no answer is said to be unknown, and pressing again asks about the same cancel', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: null, nonce: null });
    showMany([buy('0x01')]);
    await press('Cancel all in ETH-PERP (1)');
    await confirm('Cancel 1 order');
    expect(document.querySelector('[data-testid="venue-cancel-ask"]')?.textContent).toContain('The venue has given no definite answer');
    await press('Cancel 1 order');
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]).toEqual(run.mock.calls[0]);
  });

  // Catches: "Cancel all" refused outright because the venue takes fewer orders in one request than are open.
  it('more orders than one request takes go out in as many as it needs, after the one confirm that said so', async () => {
    showMany([buy('0x01'), buy('0x02'), buy('0x03')], 2);
    await press('Cancel all in ETH-PERP (3)');
    expect(document.querySelector('[data-testid="venue-cancel-ask"]')?.textContent).toContain(
      '3 open orders are cancelled. TEST venue takes at most 2 in one request',
    );
    expect(run).not.toHaveBeenCalled();
    await confirm('Cancel 3 orders');
    expect(sentIds()).toEqual([['0x01', '0x02'], ['0x03']]);
    expect(new Set(run.mock.calls.map(([, opts]) => opts?.actionKey)).size).toBe(2);
    expect(document.querySelectorAll('[data-testid="venue-cancel-lines"] [data-ok="yes"]')).toHaveLength(3);
  });

  // Catches: a later request with no answer read as done, or pressing again repeating the request that was already taken.
  it('when a later request gets no answer it says so, and pressing again asks about that one only, under its own key', async () => {
    run.mockResolvedValueOnce(accepted(2)).mockResolvedValueOnce({ kind: 'unknown', clientOrderId: null, nonce: null });
    showMany([buy('0x01'), buy('0x02'), buy('0x03')], 2);
    await press('Cancel all in ETH-PERP (3)');
    await confirm('Cancel 3 orders');
    expect(document.querySelectorAll('[data-testid="venue-cancel-lines"] li')).toHaveLength(2);
    expect(document.querySelector('[data-testid="venue-cancel-ask"]')?.textContent).toContain('The venue has given no definite answer');
    await press('Cancel 1 order');
    expect(sentIds()).toEqual([['0x01', '0x02'], ['0x03'], ['0x03']]);
    expect(run.mock.calls[2]).toEqual(run.mock.calls[1]);
    expect(document.querySelectorAll('[data-testid="venue-cancel-lines"] [data-ok="yes"]')).toHaveLength(3);
  });
});

function Row({ order }: { order: VenueOrder }) {
  const drop = useOrderDrop({ owner: OWNER, markets: [MARKET], send });
  return (
    <>
      <button type="button" onClick={() => drop.cancel(order)}>
        Cancel row
      </button>
      {drop.review}
    </>
  );
}

function showRow(order: VenueOrder) {
  venue.orders = [order];
  act(() =>
    root.render(
      <TestVenueProvider api={api}>
        <Row order={order} />
      </TestVenueProvider>,
    ),
  );
}

describe('cancelling one order from a table', () => {
  // Catches: a review put before the one cancel that carries no risk, or leave to remove a stop sent along with it.
  it('an ordinary order goes at one press, never with leave to take a stop off', async () => {
    showRow(buy('0x01'));
    await press('Cancel row');
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ venueClientOrderId: '0x01' }), {});
  });

  // Catches: a target cancelled with nothing said about the stop that stays, which reads as if the position were bare.
  it('a target says how much of the position its stop still covers', async () => {
    const target = { ...stop('0x03'), trigger: { ...stop('0x03').trigger!, price: '2900', role: 'take_profit' } } as VenueOrder;
    showRow(target);
    venue.orders = [target, stop('0x02', '0.1')];
    await press('Cancel row');
    expect(document.querySelector('[data-line="stop-left"]')?.textContent).toBe('On 0.1 ETH of it');
    expect(warned()).toEqual([]);
  });

  // Catches: a stop cancelled from the orders table at one press, leaving the position with none and saying nothing.
  it('a stop is reviewed first, and the review says the position is left without one', async () => {
    showRow(stop('0x02'));
    await press('Cancel row');
    expect(send).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="protect-cancel-review"]')?.textContent).toContain('stop loss on ETH-PERP');
    expect(warned()).toEqual(['This leaves your long position of 0.3 ETH with no stop.']);
    await confirm('Confirm cancel');
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ venueClientOrderId: '0x02' }), { removesStop: true });
  });

  // Catches: the venue refusing a reviewed cancel because it cannot see the engine-run stop that still covers the position.
  it('a second stop run on our engine means no warning, and the venue is still told the stop goes', async () => {
    venue.protections = [engineStop];
    showRow(stop('0x02'));
    await press('Cancel row');
    expect(warned()).toEqual([]);
    await confirm('Confirm cancel');
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.anything(), { removesStop: true });
  });

  // Catches: a cancel sent for a stop that is gone, and its refusal shown as if the stop still stood.
  it('a stop that already fired or was cancelled is said to be gone, and nothing is sent', async () => {
    showRow(stop('0x02'));
    venue.orders = [];
    await press('Cancel row');
    expect(document.querySelector('[data-testid="order-cancel-problem"]')?.textContent).toContain('no longer armed, so nothing was sent');
    expect(send).not.toHaveBeenCalled();
  });
});
