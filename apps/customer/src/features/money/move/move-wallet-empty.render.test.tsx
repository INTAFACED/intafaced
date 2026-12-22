// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { savePreferences } from '../../../shared/preferences';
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

  // Catches: Deposit offering only the wallet while the money is in Spending, so a funded trader can't fund the trading
  // account; no type or other test reads the sheet with money at the partner.
  it('offers the spending account: as the source when the wallet holds nothing or can’t be read, else one press away', () => {
    const door = 'Move from your spending account';
    state.chainId = 84532;
    try {
      for (const wallet of ['0', null]) {
        Object.assign(state, { wallet, free: '0', spending: '1000' });
        const page = sheet();
        expect(page).toMatch(/Spending account[\s\S]*>From<[\s\S]*1,000\.00[\s\S]*Trading account/);
        expect(page).not.toContain('aria-label="Keypad"');
      }
      Object.assign(state, { wallet: '10', spending: '1000' });
      expect(sheet()).toContain(door);
      for (const spending of ['0', null]) {
        Object.assign(state, { wallet: '10', spending });
        expect(sheet()).not.toContain(door);
      }
    } finally {
      Object.assign(state, { spending: null, chainId: 421614 });
    }
  });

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
