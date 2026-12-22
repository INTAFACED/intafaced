// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import { heldKeys, type ActionResult, type RunAction } from '../../venue/VenueKit';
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

const venueApiProps = {
  preview: () =>
    Promise.resolve({ ok: true, data: { asOf: '2026-12-01T00:00:00.000Z', value: { lock: { amount: '78', asset: 'USDC' } } } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf: '2026-12-01T00:00:00.000Z', value: [order] } }),
};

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
  locked: '80',
  lockedAsset: 'USDC',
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
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function press(name: string) {
  await act(async () => void button(name)!.click());
  await pass(10);
}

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
          asOf: new Date(TEST_NOW_MS),
        } as never,
      };
      return Promise.resolve(answer);
    };
    await act(async () =>
      root.render(
        <TestVenueProvider api={venueApiProps}>
          <VenueEditOrder order={order} market={market} status={status} owner={OWNER} run={run} onDone={() => {}} onClose={() => {}} />
        </TestVenueProvider>,
      ),
    );
    await type('Price', '39000');
    await press('Review new price');
    await pass(700);
    await press('Cancel and replace');

    const replace = sent.find((i) => i.kind === 'replace_order');
    expect(replace?.kind).toBe('replace_order');
    const replacementKey = replace!.kind === 'replace_order' ? replace!.order.clientOrderKey : '';
    expect(heldKeys(OWNER).get(REPLACEMENT)).toBe(replacementKey);
  });
});
