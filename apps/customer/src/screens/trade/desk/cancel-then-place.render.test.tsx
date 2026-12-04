// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import type { VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import type { ActionResult, RunAction } from '../../../features/trade/venue/VenueKit';
import { recordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';
import { VenueEditOrder } from './VenueOrderChanges';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// On the Hyperliquid TEST network a one-action replacement carries no builder fee, so Edit cancels the resting
// order and then places the reviewed one, which carries the fee as any order does. The order and its market are the
// venue's recorded answers (J-cex-spot-01's resting limit order), and the status's flag is the real adapter's own
// declaration. Nothing new is placed unless the venue says definitely that the order is cancelled with none of it filled.

let readBack: VenueOrder | null = null;
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    useVenueApi: () => ({
      preview: () =>
        Promise.resolve({ ok: true, data: { asOf: '2026-12-04T00:00:00.000Z', value: { lock: { amount: '10.5', asset: 'USDC' } } } }),
      orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: '2026-12-04T00:00:00.000Z', value: readBack } }),
    }),
  };
});

let order: VenueOrder;
let market: VenueMarket;
let owner: string;
let status: VenueUp;
beforeAll(async () => {
  const venue = await recordedVenueAccount('frozen-2026-12-04-J-cex-spot-01', { afterWrites: 2 });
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
const press = (name: string) => act(async () => void button(name)!.click());
const note = () => document.body.querySelector('[data-testid="venue-edit-note"]')?.textContent ?? '';

const definite = (outcome: Record<string, unknown>): ActionResult =>
  ({
    kind: 'outcome',
    reused: false,
    clientOrderId: null,
    nonce: '1',
    outcome: { definite: true, venueRef: null, asOf: new Date(), ...outcome },
  }) as never;
const cancelled = definite({ accepted: true, order: null, legs: [{ definite: true, accepted: true }] });

/** The answers in turn, every intent sent kept with its action key. */
function venueAnswering(...answers: ActionResult[]) {
  const sent: Array<{ intent: VenueIntent; actionKey: string | undefined }> = [];
  const run: RunAction = (intent, opts) => {
    sent.push({ intent, actionKey: opts?.actionKey });
    return Promise.resolve(answers.shift() ?? { kind: 'unknown', clientOrderId: null, nonce: null });
  };
  return { sent, run };
}

async function editPrice(run: RunAction, price: string) {
  await act(async () =>
    root.render(
      <VenueEditOrder order={order} market={market} status={status} owner={owner} run={run} onDone={() => {}} onClose={() => {}} />,
    ),
  );
  await type('Price', price);
  await press('Review new price');
  expect(document.body.querySelector('[data-testid="venue-replace-review"]')?.textContent).toContain('cancelled on the venue first');
  await press('Cancel and replace');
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
    expect(note()).toContain('The replacement 0xbbbb0000000000000000000000000002 rests at 2.2');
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
