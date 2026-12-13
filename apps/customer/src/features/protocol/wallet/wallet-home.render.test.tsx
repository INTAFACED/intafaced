// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MADE = `0x${'ab'.repeat(20)}`;
const BROWSER = `0x${'cd'.repeat(20)}`;
const state = vi.hoisted(() => ({
  made: null as string | null,
  browser: null as string | null,
  readFor: [] as string[],
  traded: false,
  connect: vi.fn(async () => {}),
}));

vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'u-15266', api: {} }),
  useApi: () => ({}),
}));
vi.mock('./WalletProvider', () => ({
  WalletProvider: ({ children }: { children: unknown }) => children,
  useWallet: () =>
    state.browser
      ? {
          status: 'connected',
          address: state.browser,
          guard: { ok: true },
          connected: { info: { uuid: 'w-1', name: 'TEST wallet' } },
          wallets: [{ info: { uuid: 'w-1', name: 'TEST wallet' } }],
          problem: null,
          idleMinutes: null,
          setIdleMinutes: () => {},
          connect: state.connect,
          disconnect: () => {},
          switchNetwork: async () => {},
        }
      : {
          status: 'idle',
          address: null,
          guard: null,
          connected: null,
          wallets: [{ info: { uuid: 'w-1', name: 'TEST wallet' } }],
          problem: null,
          idleMinutes: null,
          setIdleMinutes: () => {},
          connect: state.connect,
          disconnect: () => {},
          switchNetwork: async () => {},
        },
}));
vi.mock('../embedded-wallet/embedded-wallet-api', () => ({
  createEmbeddedWalletApi: () => ({
    status: async () => ({
      ok: true,
      data: {
        provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: false, recovery: false } },
        wallet: state.made
          ? {
              address: state.made,
              providerWalletId: 'w',
              provider: 'test',
              idempotencyKey: 'k',
              createdAt: '2026-12-12T00:00:00Z',
              test: true,
              holdsKey: false,
            }
          : null,
        gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
      },
    }),
  }),
}));
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  createProtocolApi: () => ({ chainStatus: () => new Promise(() => undefined) }),
}));
vi.mock('../explorer/explorer-api', () => ({
  createExplorerApi: () => ({
    addressSummary: async () => ({ ok: true, data: { kind: 'account', balance: '0', asOfHeight: 100, asOf: '2026-12-12T04:00:00.000Z' } }),
    addressTxs: async () => ({ ok: true, data: { rows: [], nextCursor: null } }),
  }),
}));
vi.mock('../post-quantum/post-quantum-api', () => ({
  createPostQuantumApi: () => ({ status: async () => ({ ok: true, data: { available: true, account: null } }) }),
}));
vi.mock('../embedded-wallet/trading-session', () => ({
  createTradingSessionApi: () => ({
    door: async () => ({
      ok: true,
      data: {
        enabled: true,
        available: true,
        venue: { id: 'v', displayName: 'TEST venue', proofLevel: 'test' },
        test: true,
        builder: null,
      },
    }),
    session: async (owner: string) => ({
      ok: true,
      data: {
        venueId: 'v',
        owner,
        current: {
          sessionId: 's',
          actionKey: 'a',
          agentAddress: BROWSER,
          validUntil: '2026-12-18T00:00:00.000Z',
          state: 'live',
          replacedBy: null,
          refusal: null,
        },
        asOf: '2026-12-12T04:00:00.000Z',
      },
    }),
  }),
}));
vi.mock('../venue-wallet/venue-wallet-api', () => ({
  createVenueWalletApi: () => ({ status: async () => ({ ok: true, data: { connections: [], made: null } }) }),
}));
vi.mock('../venue-wallet/venue-account-api', async (original) => ({
  ...(await original<typeof import('../venue-wallet/venue-account-api')>()),
  createVenueAccountApi: () => ({
    deposits: async () => ({ ok: true, data: { value: [] } }),
    withdrawals: async () => ({ ok: true, data: { value: [] } }),
  }),
}));
vi.mock('../../trade', () => ({
  useOwnMadeWalletConnectedOnEveryDevice: () => {},
  useVenueMode: () => ({
    mode: 'on',
    status: {
      available: true,
      chainId: 421614,
      test: true,
      venue: { id: 'v', displayName: 'TEST venue' },
      deposit: { chainId: 421614, token: `0x${'11'.repeat(20)}`, asset: 'USDC', decimals: 6 },
    },
  }),
  venueApi: () => ({
    bestPrices: async () => ({ ok: true, data: { value: { symbol: 'ETH-PERP', bid: '1600', ask: '1601' } } }),
    fills: async () => ({ ok: true, data: { value: state.traded ? [{}] : [] } }),
  }),
}));
vi.mock('../../account', () => ({ FreezeSheet: () => null }));
vi.mock('../../money', () => ({
  MoveMoneySheet: () => null,
  venueLines: () => [],
  venueWithdrawalLines: () => [],
  walletLines: () => [],
  useStanding: (address: string) => {
    state.readFor.push(address);
    return {
      wallet: {
        data: {
          ok: true,
          asOf: '2026-12-12T04:00:00.000Z',
          unread: [],
          rows: [
            { symbol: 'USDC', token: `0x${'11'.repeat(20)}`, amount: '25' },
            { symbol: 'ETH', token: null, amount: '0.5' },
          ],
        },
        failure: null,
        reload: () => {},
      },
      standing: { parts: [] },
      partner: { state: 'unread', verify: true },
    };
  },
}));

import { WalletHomeRoom } from './WalletHomeRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  state.made = null;
  state.browser = null;
  state.readFor = [];
  state.traded = false;
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

async function mount(ready: (host: HTMLDivElement) => void) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<WalletHomeRoom />));
  await vi.waitFor(() => ready(host), { timeout: 4000 });
}
const heads = () => [...host.querySelectorAll('h2')].map((h) => h.childNodes[0]?.textContent?.trim());
const names = () => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());

describe('/wallet is the drawn wallet page for the person’s own wallet', () => {
  // Catches: /wallet showing "connect a wallet" to a person whose wallet was made in the sign-up sheet, because it reads only a browser connection; the made wallet is a server record no type ties to the browser wallet.
  it('a wallet made in the sign-up sheet and no browser connection: the page reads the made address, never "connect a wallet"', async () => {
    state.made = MADE;
    await mount(() => expect(host.querySelector('.app-walletcard')).not.toBeNull());
    expect(host.querySelector('[data-route="wallet"]')?.getAttribute('data-wallet-source')).toBe('made');
    expect(new Set(state.readFor)).toEqual(new Set([MADE]));
    expect(host.querySelector('.app-walletchoice')).toBeNull();
    expect(host.querySelector('h1')?.textContent).toBe('Your wallet');
    expect(host.querySelector('.app-walletcard')?.textContent).toContain('0xabab…abab');
    expect(host.querySelector('.app-walletcard .app-tag')?.textContent).toBe('Passkey');
    expect(host.querySelector('[aria-label="Address code"]')?.getAttribute('data-value')).toContain(MADE);
  });

  // Catches: /wallet keeping panels the drawing does not have, or a traded wallet with no backup saying "Ready": no type says which panels the drawing holds, or that a first fill makes the backup due.
  it('shows the drawn panels and only those, with USDC, ETH and "Backup not done" on the card after a first trade', async () => {
    state.made = MADE;
    state.traded = true;
    await mount(() => expect(host.querySelector('.app-walletcard')?.textContent).toContain('Backup not done'));
    const card = host.querySelector('.app-walletcard')?.textContent ?? '';
    expect(card).toContain('25.00');
    expect(card).toContain('USDC');
    expect(card).toContain('ETH 0.5');
    await vi.waitFor(() => expect(host.querySelector('[data-asset="ETH"]')?.textContent).toContain('≈ $800.00'));
    expect(heads()).toEqual(['In your wallet', 'Receive', 'Protection', 'Spending account', 'Connected']);
    expect([...host.querySelectorAll('[data-asset]')].map((row) => row.getAttribute('data-asset'))).toEqual(['USDC', 'ETH']);
    expect(host.textContent).toContain('Verify your identity');
    for (const gone of ['Disconnect', 'Overview', 'Venue account', 'Open My wallet']) expect(names()).not.toContain(gone);
  });
});
