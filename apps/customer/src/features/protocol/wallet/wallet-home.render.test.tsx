// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MADE = `0x${'ab'.repeat(20)}`;
const BROWSER = `0x${'cd'.repeat(20)}`;
const state = vi.hoisted(() => ({
  made: null as string | null,
  browser: null as string | null,
  portfolioFor: [] as string[],
  connect: vi.fn(async () => {}),
}));

vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'u-15266', api: {} }),
  useApi: () => ({}),
}));
vi.mock('./WalletProvider', () => ({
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
  createProtocolApi: () => ({
    portfolio: async (address: string) => {
      state.portfolioFor.push(address);
      return {
        ok: true,
        data: {
          address,
          blockNumber: '100',
          asOf: '2026-12-12T04:00:00.000Z',
          totalUsd: '25',
          unpriced: 0,
          holdings: [
            {
              token: `0x${'11'.repeat(20)}`,
              name: 'TEST USD Coin',
              symbol: 'USDC',
              decimals: 6,
              balance: '25000000',
              usd: '1',
              reason: null,
              valueUsd: '25',
              entry: null,
            },
          ],
          pnl: null,
          drawdown: null,
        },
      };
    },
  }),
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
vi.mock('../../money', () => ({ usePartnerWithdrawable: () => ({ state: 'none' }) }));

import { WalletHomeRoom } from './WalletHomeRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  state.made = null;
  state.browser = null;
  state.portfolioFor = [];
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
const links = () => [...host.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
const buttons = () => [...host.querySelectorAll('button')].map((b) => b.textContent?.trim());

describe('/wallet is the drawn wallet page for the person’s own wallet (#15266)', () => {
  it('a wallet made in the sign-up sheet and no browser connection: the page reads the made address, never "connect a wallet"', async () => {
    state.made = MADE;
    await mount(() => expect(host.querySelector('.app-walletcard')).not.toBeNull());
    expect(host.querySelector('[data-route="wallet"]')?.getAttribute('data-wallet-source')).toBe('made');
    expect(state.portfolioFor).toContain(MADE);
    expect(host.textContent).not.toContain('Connect a wallet to see its portfolio');
    expect(host.querySelector('.app-walletchoice')).toBeNull();
    expect(host.querySelector('.app-walletcard')?.textContent).toContain('Passkey');
    expect(host.querySelector('.app-walletcard')?.textContent).toContain('0xabab…abab');
    expect(host.querySelector('h1')?.textContent).toBe('Your wallet');
    await vi.waitFor(() =>
      expect(heads()).toEqual(
        expect.arrayContaining(['In your wallet', 'Receive', 'Protection', 'Spending account', 'Connected', 'Recent']),
      ),
    );
    expect(host.querySelector('[aria-label="Address code"]')?.getAttribute('data-value')).toContain(MADE);
    expect(buttons()).toEqual(expect.arrayContaining(['Deposit', 'Pay yourself']));
    await vi.waitFor(() => expect(host.textContent).toContain('Trades on the venue, never withdraws'));
    expect(buttons()).toContain('Connect TEST wallet');
  });

  it('no wallet yet: the passkey-first choice, the dimmed "In your wallet" and "How it is kept", with the journeys’ doors kept', async () => {
    await mount(() => expect(host.querySelector('.app-walletchoice')).not.toBeNull());
    expect(host.querySelector('[data-route="wallet"]')?.getAttribute('data-wallet-source')).toBe('none');
    expect(links()).toEqual(
      expect.arrayContaining([
        ['Create with a passkey', '/wallet/embedded'],
        ['Open My wallet', '/wallet/embedded'],
      ]),
    );
    expect(host.textContent).toContain('No seed phrase to lose');
    expect(host.textContent).toContain('Your money stays in a wallet only you control. We never hold it.');
    expect(buttons()).toContain('Connect TEST wallet');
    expect(heads()).toEqual(expect.arrayContaining(['In your wallet', 'How it is kept']));
    expect(host.querySelector('.app-preview__ghost')?.getAttribute('aria-hidden')).toBe('true');
    expect(state.portfolioFor).toEqual([]);
  });

  it('a browser wallet connected: its address, network and Disconnect, read for that address', async () => {
    state.made = MADE;
    state.browser = BROWSER;
    await mount(() => expect(host.querySelector('[data-wallet-address]')?.textContent).toBe(BROWSER));
    expect(host.querySelector('[data-wallet-network="ok"]')).not.toBeNull();
    expect(buttons()).toContain('Disconnect');
    expect(state.portfolioFor).toContain(BROWSER);
    expect(host.querySelector('[data-route="wallet"]')?.getAttribute('data-wallet-source')).toBe('browser');
  });
});
