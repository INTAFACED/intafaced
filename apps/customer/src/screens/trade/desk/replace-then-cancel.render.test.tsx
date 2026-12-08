// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import { heldKeys, type ActionResult, type RunAction } from '../../../features/trade/venue/VenueKit';
import { VenueEditOrder } from './VenueOrderChanges';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A limit order changed by Cancel and replace leaves a replacement whose row's Cancel must still cancel it
// (J-derivatives-04 #4). On a venue that declares no batch cancel (`cancelsPerAction` unset), the row cancels only by the
// order's own business key, so the edit dialog must keep the replacement's key where the row reads it.
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    useVenueApi: () => ({
      preview: () =>
        Promise.resolve({ ok: true, data: { asOf: '2026-12-01T00:00:00.000Z', value: { lock: { amount: '78', asset: 'USDC' } } } }),
    }),
  };
});

const OWNER = '0x1111111111111111111111111111111111111111';
const ORIGINAL = '0xaaaa0000000000000000000000000001';
const REPLACEMENT = '0xbbbb0000000000000000000000000002';
const order = {
  symbol: 'BTC-PERP',
  venueClientOrderId: ORIGINAL,
  side: 'buy',
  type: 'limit',
  price: '40000',
  amount: '0.002',
  remaining: '0.002',
  status: 'open',
  timeInForce: 'GTC',
  reduceOnly: false,
} as VenueOrder;
const market = { symbol: 'BTC-PERP', tickSize: '1', lotSize: '0.001' } as VenueMarket;
const status = { venue: { displayName: 'TEST venue' }, test: true } as VenueUp;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  sessionStorage.clear();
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

describe('Cancel and replace, then Cancel on the replacement', () => {
  it("keeps the replacement's business key, so its row's Cancel names it", async () => {
    const sent: VenueIntent[] = [];
    const run: RunAction = (intent) => {
      sent.push(intent);
      const answer: ActionResult = {
        kind: 'outcome',
        reused: false,
        clientOrderId: null,
        nonce: '1',
        outcome: {
          definite: true,
          accepted: true,
          venueRef: null,
          order: null,
          legs: [
            { definite: true, accepted: true },
            {
              definite: true,
              accepted: true,
              order: { venueClientOrderId: REPLACEMENT, price: '39000', locked: '78', lockedAsset: 'USDC' },
            },
          ],
          asOf: new Date(),
        } as never,
      };
      return Promise.resolve(answer);
    };
    await act(async () =>
      root.render(
        <VenueEditOrder order={order} market={market} status={status} owner={OWNER} run={run} onDone={() => {}} onClose={() => {}} />,
      ),
    );
    await type('Price', '39000');
    await press('Review new price');
    await press('Cancel and replace');

    const replace = sent.find((i) => i.kind === 'replace_order');
    expect(replace?.kind).toBe('replace_order');
    const replacementKey = replace!.kind === 'replace_order' ? replace!.order.clientOrderKey : '';
    // The row's Cancel (VenueBlotter, VenueSpotDesk) reads this page's held keys by the venue's client order id.
    expect(heldKeys(OWNER).get(REPLACEMENT)).toBe(replacementKey);
  });
});
