// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x00000000000000000000000000000000000000aa';
const SUB = '0x00000000000000000000000000000000000000bb';
/** The allowance as svc-trade answers it: 20 USDC until the agent's order draws 6.12 of it. */
let left = '20';
const allowance = () => ({
  allowanceId: '33333333-3333-4333-8333-333333333333',
  status: 'active',
  subAccount: SUB,
  asset: 'USDC',
  amount: '20',
  left,
  period: 'week',
  endsAt: '2026-12-17T00:00:00.000Z',
  agentAddress: '0x00000000000000000000000000000000000000cc',
  permissionOnVenue: true,
  agentKeyHeld: true,
  next: null,
  test: true,
});

vi.mock('../session/session', () => {
  const api = {
    rest: async (path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) => {
      if (path.endsWith('/allowances') && opts.method !== 'POST') return { ok: true, data: { allowances: [allowance()] } };
      if (path.endsWith('/orders/preview'))
        return {
          ok: true,
          data: {
            symbol: 'BTC-USDC',
            side: 'buy',
            type: 'market',
            size: '0.0001',
            price: '61200',
            notional: '6.12',
            asset: 'USDC',
            fee: null,
            left: '20',
            test: true,
          },
        };
      if (path.endsWith('/orders') && opts.method === 'POST') {
        // As svc-trade does: the order draws on the allowance before it is sent.
        left = '13.88';
        const body = opts.body as { orderId: string };
        return {
          ok: true,
          data: {
            orderId: body.orderId,
            symbol: 'BTC-USDC',
            side: 'buy',
            size: '0.0001',
            price: '61200',
            signedBy: '0x00000000000000000000000000000000000000cc',
            subAccount: SUB,
            state: 'accepted',
            order: null,
          },
        };
      }
      if (path.endsWith('/orders')) return { ok: true, data: { orders: [] } };
      return { ok: false, reason: 'error', message: 'unexpected' };
    },
    call: async (record: { path: string }) => {
      if (record.path === 'own.access.get')
        return {
          ok: true,
          data: {
            grants: [
              {
                id: '44444444-4444-4444-8444-444444444444',
                venueId: 'TEST',
                owner: OWNER,
                subAccount: SUB,
                name: 'Sub-account A',
                grantedAt: '2026-12-10T00:00:00.000Z',
                endsAt: '2026-12-31T00:00:00.000Z',
              },
            ],
          },
        };
      if (record.path === 'own.trade.draft')
        return { ok: true, data: { side: 'buy', base: 'BTC', size: '0.0001', type: 'market', price: null, label: 'TEST' } };
      return { ok: false, reason: 'error', message: 'unexpected' };
    },
  };
  return { useSession: () => ({ api, userId: 'user-1' }), useApi: () => api };
});
vi.mock('../protocol/wallet/WalletProvider', () => ({
  WalletProvider: ({ children }: { children: unknown }) => children,
  useWallet: () => ({
    status: 'connected',
    address: OWNER,
    chainId: 84532,
    guard: null,
    wallets: [],
    problem: null,
    disconnect: () => undefined,
    sign: async () => ({ status: 'rejected' }),
  }),
}));
vi.mock('../trade/use-venue-mode', () => ({
  useVenueMode: () => ({ mode: 'on', status: { enabled: true, available: true, chainId: 84532 }, reload: () => undefined }),
}));

const { AllowancePage } = await import('./AgentAllowance');

const AGENT = {
  id: '55555555-5555-4555-8555-555555555555',
  template: 'navigator',
  name: 'TEST agent',
  instructions: '',
  tools: [],
  perSessionCap: null,
  version: 1,
  state: 'active',
  findings: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
} as never;

/** Lets every answer the mocked services already gave reach the page: they resolve as microtasks, never on a clock. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

describe('Allowance page after an approved agent order (J-agents-08 #4 #6)', () => {
  // Catches: the allowance's Left staying at its figure from before an approved agent order drew on it, until a reload; types and schemas pass with a stale figure.
  it("shows the allowance's Left as svc-trade holds it after the draw, with no reload (#14872)", async () => {
    const host = document.createElement('div');
    document.body.append(host);
    await act(async () => createRoot(host).render(<AllowancePage agent={AGENT} />));
    await settle();
    expect(host.querySelector('[data-testid="allowance-left"]')?.textContent).toBe('20 USDC left');

    const ask = host.querySelector('form[aria-label="Ask the agent"] input') ?? [...host.querySelectorAll('input')].at(-1)!;
    await act(async () => {
      const input = ask as HTMLInputElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'buy 0.0001 BTC at market');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (ask.closest('form') as HTMLFormElement).requestSubmit());
    await settle();
    const approve = [...host.querySelectorAll('section[role=region] button')].at(-1) as HTMLButtonElement;
    expect(approve).toBeTruthy();
    await act(async () => approve.click());
    await settle();

    expect(host.querySelector('[data-testid="allowance-left"]')?.textContent).toBe('13.88 USDC left');
  });
});
