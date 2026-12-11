// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0x1111111111111111111111111111111111111111';
const KEY = '7f6c1f2e-0d3b-4f4a-9a51-1b2c3d4e5f60';
const order = (over: object = {}) => ({
  venueOrderId: '901',
  venueClientOrderId: '0xabc',
  symbol: 'BTC-USDC',
  side: 'buy' as 'buy' | 'sell',
  type: 'market',
  timeInForce: 'IOC' as 'GTC' | 'IOC' | 'ALO',
  price: '60100',
  amount: '0.0005',
  filled: '0.0005',
  remaining: '0',
  averagePrice: '60010',
  status: 'filled',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: false,
  ...over,
});
const kept = (over: object = {}) => ({
  actionKey: `agent:order:${KEY}:spot-buy`,
  venueClientOrderId: '0xabc',
  origin: `agent:${KEY}`,
  state: 'accepted' as 'accepted' | 'unknown' | 'refused' | 'not_sent',
  order: order() as ReturnType<typeof order> | null,
  asOf: '2026-11-13T10:00:00.000Z',
  ...over,
});

const venue = { agentAccounts: vi.fn(), keptOrders: vi.fn() };
vi.mock('../venue-api', async (actual) => ({ ...(await actual<typeof import('../venue-api')>()), venueApi: () => venue }));
vi.mock('../../session/session', () => ({ useSession: () => ({ userId: 'u-test', api: {} }) }));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AssistantOrders, ASSISTANT_ORDER_PAGES, assistantOrders } = await import('./AssistantOrders');
const { ordersCopy } = await import('./orders-copy');

function Harness() {
  const { t } = ordersCopy.useCopy();
  return <AssistantOrders t={t} revision={0} />;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venue.agentAccounts.mockReset();
  venue.keptOrders.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
async function show() {
  await act(async () => root.render(<Harness />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return host.querySelector('[data-testid="assistant-orders"]')!;
}
const accounts = (...owners: string[]) => ({
  ok: true,
  data: { accounts: owners.map((owner, i) => ({ accountId: `a${i}`, status: 'open', owner, subAccount: `0x${i}` })) },
});

describe('Orders by your assistant', () => {


  it('says the assistant has placed nothing, and names a refused, unknown or unsent order in words', async () => {
    venue.agentAccounts.mockResolvedValue({ ok: true, data: { accounts: [] } });
    expect((await show()).textContent).toContain('Your assistant hasn’t placed an order.');
    expect(venue.keptOrders).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    venue.agentAccounts.mockResolvedValue(accounts(OWNER));
    venue.keptOrders.mockResolvedValue({
      ok: true,
      data: {
        orders: [
          kept({ actionKey: 'a1', state: 'refused', order: null }),
          kept({ actionKey: 'a2', state: 'unknown', order: null }),
          kept({ actionKey: 'a3', state: 'not_sent', order: null }),
        ],
        nextCursor: null,
      },
    });
    const rows = [...(await show()).querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.querySelectorAll('td')[5]!.textContent)).toEqual(['Not sent', 'Status pending confirmation', 'Refused']);
    expect(rows.map((r) => r.querySelectorAll('td')[0]!.textContent)).toEqual(['not known', 'not known', 'not known']);
    expect(assistantOrders([kept({ origin: null })])).toEqual([]);
  });

  it('says the venue account is off here when the door is off, and shows a failure in words', async () => {
    venue.agentAccounts.mockResolvedValue({ ok: false, reason: 'error', message: 'off', code: 'trade.user_venue_off', status: 404 });
    expect((await show()).textContent).toContain('Connected-wallet trading is not currently available');
    act(() => root.unmount());
    root = createRoot(host);
    venue.agentAccounts.mockResolvedValue(accounts(OWNER));
    venue.keptOrders.mockResolvedValue({ ok: false, reason: 'error', message: 'down', code: 'trade.venue_down', status: 503 });
    const failed = await show();
    expect(failed.querySelector('[data-testid="failure"]')).not.toBeNull();
    expect(failed.querySelector('tbody')).toBeNull();
  });
});
