// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';

const OWNER = '0x00000000000000000000000000000000000000aa';
const state = vi.hoisted(() => ({ wallet: '0' as string | null, free: '25', spending: null as string | null, chainId: 421614 }));
const DEPOSIT_ROUTE = {
  chainId: 421614,
  token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
  tokenDecimals: 6,
  address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
  asset: 'USDC',
  minimum: '5',
  confirmations: null,
  network: 'Arbitrum Sepolia',
  warning: null,
};

vi.mock('../../trade', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  useOwner: () => OWNER,
  useVenueApi: () => ({}),
  useVenueMode: () => ({ mode: 'on', status: { available: true, test: true, venue: { id: 'test-venue', displayName: 'TEST venue' } } }),
}));

import { MoveMoneySheet } from './MoveMoneySheet';

(Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number }): void }).setViewport({ width: 390 });

const spendingOf = (balance: string) => ({
  id: 'main',
  kind: 'primary',
  assetId: 'USDC',
  balance,
  heldAt: { label: 'TEST partner bank', asOf: '2026-12-19T00:00:00.000Z', figure: { state: 'known' } },
});

const sheet = () =>
  renderToString(
    <TestResourceProvider
      value={(_load, key) => ({
        resource: key.startsWith('venue-deposit-panel:')
          ? { status: 'ready', data: { enabled: true, available: true, deposit: { ...DEPOSIT_ROUTE, chainId: state.chainId } } as never }
          : key.startsWith('move-wallet:')
            ? { status: 'ready', data: state.wallet as never }
            : key.startsWith('move-venue:')
              ? { status: 'ready', data: { asset: 'USDC', withdrawable: state.free } as never }
              : { status: 'loading' },
        reload: () => undefined,
      })}
    >
      <TestPolledProvider
        value={(_load, key) => ({
          data: (key.startsWith('standing:partner:') && state.spending !== null ? [spendingOf(state.spending)] : null) as never,
          failure: null,
          reload: () => undefined,
        })}
      >
        <TestSessionProvider value={{ api: {}, userId: 'TEST-user' }}>
          <TestWalletProvider value={{ chainId: 421614, read: async () => null, sign: async () => ({ status: 'rejected' }) }}>
            <MoveMoneySheet start="deposit" onClose={() => {}} />
          </TestWalletProvider>
        </TestSessionProvider>
      </TestPolledProvider>
    </TestResourceProvider>,
  ).replace(/<!-- -->/g, '');

describe('Deposit with an empty wallet (#15447)', () => {
  // Catches: Deposit offering Spending while the venue takes deposits on another network than the one the partner
  // pays the wallet on (#16475): the money leaves Spending and never arrives. No other test has money at the partner there.
  it('doesn’t offer the spending account when its money can’t reach the venue', () => {
    try {
      for (const wallet of ['0', '10']) {
        Object.assign(state, { wallet, free: '0', spending: '1000' });
        expect(sheet()).not.toContain('Spending account');
        expect(sheet()).not.toContain('Move from your spending account');
      }
    } finally {
      state.spending = null;
    }
  });
});
