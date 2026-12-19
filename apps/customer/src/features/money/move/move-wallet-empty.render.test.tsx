// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { savePreferences } from '../../../shared/preferences';
import { TestSessionProvider } from '../../session';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';

const OWNER = '0x00000000000000000000000000000000000000aa';
const state = vi.hoisted(() => ({ wallet: '0' as string | null, free: '25' }));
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

const sheet = () =>
  renderToString(
    <TestResourceProvider
      value={(_load, key) => ({
        resource: key.startsWith('venue-deposit-panel:')
          ? { status: 'ready', data: { enabled: true, available: true, deposit: DEPOSIT_ROUTE } as never }
          : key.startsWith('move-wallet:')
            ? { status: 'ready', data: state.wallet as never }
            : key.startsWith('move-venue:')
              ? { status: 'ready', data: { asset: 'USDC', withdrawable: state.free } as never }
              : { status: 'loading' },
        reload: () => undefined,
      })}
    >
      <TestPolledProvider value={() => ({ data: null, failure: null, reload: () => undefined })}>
        <TestSessionProvider value={{ api: {}, userId: 'TEST-user' }}>
          <TestWalletProvider value={{ chainId: 421614, read: async () => null, sign: async () => ({ status: 'rejected' }) }}>
            <MoveMoneySheet start="deposit" onClose={() => {}} />
          </TestWalletProvider>
        </TestSessionProvider>
      </TestPolledProvider>
    </TestResourceProvider>,
  ).replace(/<!-- -->/g, '');

describe('Deposit with an empty wallet (#15447)', () => {
  // Catches: a newcomer with nothing in the wallet meeting 0.00 with no key and no reason, or the note drawn over a
  // wallet that holds money or could not be read; no type or existing test reads the sheet with an empty wallet.
  it('says where the money is and what to do next, only while the wallet is known to be empty', () => {
    Object.assign(state, { wallet: '0', free: '25' });
    const page = sheet();
    expect(page).toContain('Your wallet has no USDC to deposit');
    expect(page).toContain('>25 USDC is already in your trading account, ready to trade.');
    expect(page).toMatch(/href="\/trade\/futures"[^>]*>(?:<[^>]*>)*Open the desk/);

    Object.assign(state, { wallet: '0', free: '0' });
    const unfunded = sheet();
    expect(unfunded).toContain('Send USDC on Arbitrum Sepolia test network to your wallet first, then deposit it here.');
    expect(unfunded).toContain(OWNER);
    expect(unfunded).toContain('Copy address');

    for (const wallet of ['10', null]) {
      Object.assign(state, { wallet, free: '25' });
      expect(sheet()).not.toContain('move-wallet-empty');
      expect(sheet()).toContain('aria-label="Keypad"');
    }
  });

  // Catches: Move exposing balances, Half/Max or wallet address while hidden.
  it('masks balances, Half/Max and empty address while keeping fee and keypad', () => {
    Object.assign(state, { wallet: '4210', free: '22976.90' });
    const visible = sheet();
    expect(visible).toMatch(/4,210\.00[\s\S]*22,976\.90/);
    expect(visible).toMatch(/Half[\s\S]*Max/);
    savePreferences({ hideBalances: true });
    try {
      const masked = sheet();
      expect(masked).not.toMatch(/4,?210|22,?976|Half|Max/);
      for (const s of ['••••', 'Network fee', 'aria-label="Keypad"']) expect(masked).toContain(s);
      Object.assign(state, { wallet: '0', free: '0' });
      expect(sheet()).not.toContain(OWNER);
    } finally {
      savePreferences({ hideBalances: false });
    }
  });
});
