// @vitest-environment happy-dom
// A resting order is edited on its own contract's tick and lot, whatever contract the desk shows: with the
// chart on BTC-PERP (tick 1, lot 0.0001), an ETH-PERP order at 2990 for 0.05 takes a new price of 2990.5 (ETH-PERP's
// tick 0.1) and a new amount of 0.051 (ETH-PERP's lot 0.001). Read from the order's own figures, the fields would allow
// no decimal on the price and two on the amount.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import { Blotter } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { preview } = vi.hoisted(() => ({ preview: vi.fn() }));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return { ...real, useVenueApi: () => ({ preview }) };
});

const OWNER = '0x1111111111111111111111111111111111111111';
const BTC = { symbol: 'BTC-PERP', kind: 'perpetual', tickSize: '1', lotSize: '0.0001', baseAsset: 'BTC' } as VenueMarket;
const ETH = { symbol: 'ETH-PERP', kind: 'perpetual', tickSize: '0.1', lotSize: '0.001', baseAsset: 'ETH' } as VenueMarket;
const status = { venue: { displayName: 'TEST venue' }, test: true } as VenueUp;
const ORDER = {
  symbol: 'ETH-PERP',
  venueClientOrderId: '0xaaaa0000000000000000000000000001',
  side: 'buy',
  type: 'limit',
  price: '2990',
  amount: '0.05',
  remaining: '0.05',
  status: 'open',
  timeInForce: 'GTC',
  reduceOnly: false,
} as VenueOrder;

const read = <T,>(value: T) => ({
  data: { venueId: 'test-venue', asOf: '2026-12-01T00:00:00.000Z', value },
  failure: null,
  reload: () => {},
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  sessionStorage.clear();
  preview.mockReset();
  preview.mockResolvedValue({ ok: true, data: { asOf: '2026-12-01T00:00:00.000Z', value: { lock: { amount: '152.5', asset: 'USDC' } } } });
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
const field = (label: string) => document.body.querySelector<HTMLInputElement>(`[data-testid="venue-edit"] input[aria-label="${label}"]`)!;
async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe("an order is edited on its own contract's tick and lot while the desk shows another", () => {
  it('with the chart on BTC-PERP, an ETH-PERP order at 2990 is reviewed at 2990.5 for 0.051', async () => {
    const account: VenueAccount = {
      balances: read([]),
      openOrders: read([ORDER]),
      fills: read([]),
      positions: read([]),
      approval: read('0'),
      reload: () => {},
    };
    await act(async () =>
      root.render(
        <Blotter
          status={status}
          market={BTC}
          perps={[BTC, ETH]}
          owner={OWNER}
          account={account}
          run={() => Promise.resolve({ kind: 'rejected' })}
          onBreakeven={() => {}}
          breakevenBusy={false}
          breakevenNote={() => null}
          desk={{ onTrade: () => {} }}
          only="orders"
        />,
      ),
    );
    await act(async () => void button('Edit')!.click());
    await type('Price', '2990.5');
    await type('Amount left', '0.051');
    expect(field('Price').value).toBe('2990.5');
    expect(field('Amount left').value).toBe('0.051');

    await act(async () => void button('Review new price')!.click());
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'ETH-PERP', price: '2990.5', amount: '0.051' });
  });
});
