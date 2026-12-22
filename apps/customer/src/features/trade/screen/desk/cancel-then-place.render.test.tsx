// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import type { VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { VenueEditOrder } from './VenueOrderChanges';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// External: On the Hyperliquid TEST network a one-action replacement carries no builder fee, so Edit cancels the resting

let readBack: VenueOrder | null = null;
let resting: VenueOrder[] = [];
const venueApiProps = {
  preview: () =>
    Promise.resolve({ ok: true, data: { asOf: '2026-12-04T00:00:00.000Z', value: { lock: { amount: '10.5', asset: 'USDC' } } } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf: '2026-12-04T00:00:00.000Z', value: resting } }),
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: '2026-12-04T00:00:00.000Z', value: readBack } }),
};

let order: VenueOrder;
let market: VenueMarket;
let owner: string;
let status: VenueUp;
beforeAll(async () => {
  const venue = await recordedVenueAccount('J-cex-spot-01-hl-venue', { afterWrites: 2 });
  order = venue.orders[0] as VenueOrder;
  market = venue.markets.find((m) => m.symbol === order.symbol)!;
  owner = venue.owner;
  const declared = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: () => Promise.reject(new Error('no reads')) }).venue;
  status = {
    venue: { displayName: declared.displayName },
    test: true,
    replacesCarryBuilderFee: declared.replacesCarryBuilderFee !== false,
  } as VenueUp;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  sessionStorage.clear();
  readBack = null;
  resting = [order];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const button = (name: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);
async function type(label: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function press(name: string) {
  await act(async () => void button(name)!.click());
  await pass(10);
}
async function confirm(name: string) {
  await pass(700);
  await press(name);
}
const note = () => document.body.querySelector('[data-testid="venue-edit-note"]')?.textContent ?? '';

const definite = (outcome: Record<string, unknown>): ActionResult =>
  ({
    kind: 'outcome',
    reused: false,
    clientOrderId: null,
    nonce: '1',
    outcome: { definite: true, venueRef: null, asOf: new Date(TEST_NOW_MS), ...outcome },
  }) as never;
const cancelled = definite({ accepted: true, order: null, legs: [{ definite: true, accepted: true }] });

function venueAnswering(...answers: ActionResult[]) {
  const sent: Array<{ intent: VenueIntent; actionKey: string | undefined }> = [];
  const run: RunAction = (intent, opts) => {
    sent.push({ intent, actionKey: opts?.actionKey });
    return Promise.resolve(answers.shift() ?? { kind: 'unknown', clientOrderId: null, nonce: null });
  };
  return { sent, run };
}

async function openEdit(run: RunAction, on: VenueUp = status) {
  await act(async () =>
    root.render(
      <TestVenueProvider api={venueApiProps}>
        <VenueEditOrder order={order} market={market} status={on} owner={owner} run={run} onDone={() => {}} onClose={() => {}} />
      </TestVenueProvider>,
    ),
  );
}

async function editPrice(run: RunAction, price: string) {
  await openEdit(run);
  await type('Price', price);
  await press('Review new price');
  expect(document.body.querySelector('[data-testid="venue-replace-review"]')?.textContent).toContain('cancelled on the venue first');
  await confirm('Cancel and replace');
}

describe('Edit on a venue whose replacement carries no builder fee (#12904)', () => {
  it('reads the real adapter: a replacement carries no builder fee on the Hyperliquid TEST network', () => {
    expect(status.replacesCarryBuilderFee).toBe(false);
    expect(order).toMatchObject({ status: 'open', type: 'limit', filled: '0' });
  });

  it('cancels the order under its own key, then places the reviewed one; never a one-action replace', async () => {
    readBack = { ...order, status: 'canceled' };
    const placed = definite({
      accepted: true,
      order: { venueClientOrderId: '0xbbbb0000000000000000000000000002', price: '2.2', locked: '11', lockedAsset: 'USDC' },
    });
    const venue = venueAnswering(cancelled, placed);
    await editPrice(venue.run, '2.2');

    expect(venue.sent.map((s) => s.intent.kind)).toEqual(['cancel_orders', 'place_order']);
    const [cancel, place] = venue.sent;
    expect(cancel!.intent).toEqual({
      kind: 'cancel_orders',
      orders: [{ symbol: order.symbol, venueClientOrderId: order.venueClientOrderId }],
    });
    expect(cancel!.actionKey).toMatch(/^replace:.+:cancel$/);
    expect(place!.intent).toMatchObject({
      kind: 'place_order',
      symbol: order.symbol,
      side: order.side,
      price: '2.2',
      amount: order.remaining,
    });
    expect(place!.actionKey).toBeUndefined();
    expect(note()).toContain('The replacement rests at 2.2');
    expect(button('Cancel and replace')).toBeUndefined();
  });

  // Catches: the raw order key and the wallet address read out as the review's own words; types and lint see only a string.
  it('names the order ids in the details row and nowhere else', async () => {
    await openEdit(venueAnswering().run);
    await type('Price', '2.2');
    await press('Review new price');
    const sheet = document.body.querySelector<HTMLElement>('[data-testid="venue-edit"]')!;
    const ids = sheet.querySelector('details[data-testid="venue-order-ids"]')!;
    expect(ids.hasAttribute('open')).toBe(false);
    expect(ids.textContent).toContain('order:');
    ids.remove();
    expect(sheet.textContent).not.toContain('order:');
    expect(sheet.textContent).not.toContain(order.venueClientOrderId!);
    expect(sheet.textContent).not.toContain(owner);
  });

  // Catches: a new price cancelling an order together with the take profit and stop loss the venue holds with it, then placing it
  // again without them; the service sees two separate requests and can't refuse it.
  it('an order the venue holds exits with is not changed: nothing is cancelled, and it says why', async () => {
    resting = [order, { ...order, venueClientOrderId: '0x51', waitsForEntry: true, parentClientOrderId: order.venueClientOrderId }];
    const venue = venueAnswering(cancelled);
    await openEdit(venue.run);
    await type('Price', '2.2');
    await press('Review new price');
    expect(note()).toContain('The venue holds a take profit or stop loss with this order, and a change would drop it. Nothing was sent');
    expect(venue.sent).toEqual([]);
  });

  it('places nothing when the venue answers the cancel unknown_order, and says the order is no longer resting', async () => {
    const venue = venueAnswering(
      definite({
        accepted: true,
        order: null,
        legs: [
          { definite: true, accepted: false, refusal: { code: 'unknown_order', detail: 'never placed, already canceled, or filled' } },
        ],
      }),
    );
    await editPrice(venue.run, '2.2');
    expect(venue.sent.map((s) => s.intent.kind)).toEqual(['cancel_orders']);
    expect(note()).toBe('This order is no longer resting (it filled or was cancelled). Nothing new was placed.');
  });

  it('places nothing when some of it filled before the cancel took, and says so', async () => {
    readBack = { ...order, status: 'canceled', filled: '2', remaining: '3' };
    const venue = venueAnswering(cancelled);
    await editPrice(venue.run, '2.2');
    expect(venue.sent.map((s) => s.intent.kind)).toEqual(['cancel_orders']);
    expect(note()).toContain('Part of this order filled before the cancel (2 filled in all). Nothing new was placed');
  });

  it('places nothing on a lost cancel answer while the order still reads open; once it reads cancelled, places', async () => {
    readBack = { ...order };
    const lost = venueAnswering({ kind: 'unknown', clientOrderId: null, nonce: null });
    await editPrice(lost.run, '2.2');
    expect(lost.sent.map((s) => s.intent.kind)).toEqual(['cancel_orders']);
    expect(note()).toContain('no definite answer that the order is cancelled. Nothing new was placed');

    act(() => root.unmount());
    root = createRoot(host);
    readBack = { ...order, status: 'canceled' };
    const later = venueAnswering({ kind: 'unknown', clientOrderId: null, nonce: null }, definite({ accepted: true, order: null }));
    await editPrice(later.run, '2.2');
    expect(later.sent.map((s) => s.intent.kind)).toEqual(['cancel_orders', 'place_order']);
  });
});

describe('a new amount on a venue that changes an order in place is reviewed once before it is sent', () => {
  const amends = () => ({ ...status, amendsInPlace: true }) as VenueUp;
  const review = () => document.body.querySelector('[data-testid="venue-amend-review"]')?.textContent ?? null;

  // Catches: "Change amount" sending the amend on its one press, before the person has seen the order it changes.
  it('Change amount shows the change and sends nothing; Confirm sends it once', async () => {
    const venue = venueAnswering(
      definite({ accepted: true, order: { remaining: '1', price: order.price, locked: '2', lockedAsset: 'USDC' } }),
    );
    await openEdit(venue.run, amends());
    await type('Amount left', '1');
    await press('Change amount');
    expect(review()).toContain(`from ${order.remaining} left to 1 left`);
    expect(venue.sent).toEqual([]);
    await confirm('Confirm new amount');
    expect(venue.sent.map((s) => s.intent)).toEqual([
      { kind: 'amend_order', symbol: order.symbol, venueClientOrderId: order.venueClientOrderId, amount: '1', price: order.price },
    ]);
    expect(note()).toContain('Your place in the queue was kept');
    expect(button('Confirm new amount')).toBeUndefined();
  });

  // Catches: an amount reviewed against 5 left still sent once part of the order has filled.
  it('an order that filled in part since the review is shown again, and only the second Confirm sends', async () => {
    const venue = venueAnswering(definite({ accepted: true, order: null }));
    await openEdit(venue.run, amends());
    await type('Amount left', '1');
    await press('Change amount');
    resting = [{ ...order, remaining: '2', status: 'partially_filled' }];
    await confirm('Confirm new amount');
    expect(venue.sent).toEqual([]);
    expect(document.body.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
    expect(review()).toContain('from 2 left to 1 left');
    await confirm('Confirm new amount');
    expect(venue.sent).toHaveLength(1);
  });

  // Catches: a change sent to an order that already filled or was cancelled.
  it('an order that is gone is said to be gone, and nothing is sent', async () => {
    const venue = venueAnswering();
    await openEdit(venue.run, amends());
    await type('Amount left', '1');
    resting = [];
    await press('Change amount');
    expect(note()).toBe('This order is no longer resting (it filled or was cancelled), so nothing was sent.');
    expect(venue.sent).toEqual([]);
  });

  // Catches: an unanswered change sent again under another key, which would change the order twice.
  it('no answer keeps the same change, and pressing again asks about it under the same key', async () => {
    const venue = venueAnswering({ kind: 'unknown', clientOrderId: null, nonce: null }, definite({ accepted: true, order: null }));
    await openEdit(venue.run, amends());
    await type('Amount left', '1');
    await press('Change amount');
    await confirm('Confirm new amount');
    expect(note()).toContain('The venue has given no definite answer');
    await press('Confirm new amount');
    expect(venue.sent).toHaveLength(2);
    expect(venue.sent[1]).toEqual(venue.sent[0]);
  });
});
