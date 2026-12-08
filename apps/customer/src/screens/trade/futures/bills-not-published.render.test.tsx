// @vitest-environment happy-dom
// Your venue accounts → Bills. A venue that publishes no liquidations (`trade.venue.not_offered`) adds no
// liquidation line and says so; every other line still lists as the venue reports it, and no code name shows.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../../features/trade/venue-api';
import { DeskViewProvider } from './desk-view';
import { VenueAccount } from './VenueAccount';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PAYMENT = { paymentId: 'TEST-pay-1', symbol: 'BTC-PERP', amount: '-0.12', asset: 'USDC', periodAt: '2026-12-01T08:00:00.000Z' };

vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    const read = (value: unknown) => ({ data: { asOf: '2026-12-02T00:00:00Z', value }, failure: null, reload: vi.fn() });
    if (key.startsWith('bills-fund:')) return read([PAYMENT]);
    if (key.startsWith('bills-liq:'))
      return {
        data: null,
        failure: {
          ok: false,
          reason: 'error',
          code: 'trade.venue.not_offered',
          message: 'TEST venue (testnet) does not offer liquidations',
        },
        reload: vi.fn(),
      };
    if (key.startsWith('bills-')) return read([]);
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useVenueApi: () => new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) }),
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST venue (testnet)', proofLevel: 'partner-sandbox' },
  chainId: 421614,
  builder: null,
  test: true,
  routes: false,
};
const OWNER = '0x1111111111111111111111111111111111111111';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Bills with a venue that publishes no liquidations (#13863)', () => {
  it('lists the funding payment as the venue reports it and names liquidations as not published, with no read failure', () => {
    act(() =>
      root.render(
        <DeskViewProvider value={{ hideBalances: false }}>
          <VenueAccount status={STATUS} owner={OWNER} />
        </DeskViewProvider>,
      ),
    );
    const tab = [...host.querySelectorAll<HTMLElement>('button, [role="radio"], [role="tab"]')].find((b) => b.textContent === 'Bills');
    act(() => tab!.click());
    const box = host.querySelector('[data-testid="venue-bills"]')!;
    expect(box.querySelector('[data-bill="funding"]')?.getAttribute('data-venue-ref')).toBe('TEST-pay-1');
    expect(box.querySelector('[data-testid="venue-read-problem"]')).toBeNull();
    expect(box.querySelector('[data-line="bills-not-published"][data-kind="liquidations"]')?.textContent).toBe(
      'Liquidation fees: not published by this venue.',
    );
    expect(box.textContent).not.toContain('does not offer');
  });
});
