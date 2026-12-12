import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const OWNER = '0x00000000000000000000000000000000000000aa';
const state = vi.hoisted(() => ({ wallet: '0' as string | null, free: '25' }));

vi.mock('../../session', () => ({ useSession: () => ({ api: {}, userId: 'TEST-user' }) }));
vi.mock('../../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../../shared/resource')>()),
  useResource: (_load: unknown, key: string) => ({
    resource: key.startsWith('move-wallet:')
      ? { status: 'ready', data: state.wallet }
      : key.startsWith('move-venue:')
        ? { status: 'ready', data: { asset: 'USDC', withdrawable: state.free } }
        : { status: 'loading' },
  }),
}));
vi.mock('../../protocol', async (original) => ({
  ...(await original<typeof import('../../protocol')>()),
  useWallet: () => ({ chainId: 421614, read: async () => null, sign: async () => ({ status: 'rejected' }) }),
  useVenueDepositRoute: () => ({
    chainId: 421614,
    token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
    tokenDecimals: 6,
    address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
    asset: 'USDC',
    minimum: '5',
    confirmations: null,
    network: 'Arbitrum Sepolia',
    warning: null,
  }),
}));
vi.mock('../../trade', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  useOwner: () => OWNER,
  useVenueApi: () => ({}),
  useVenueMode: () => ({ mode: 'on', status: { available: true, test: true, venue: { id: 'test-venue', displayName: 'TEST venue' } } }),
}));
vi.mock('../screen/standing-data', async (original) => ({
  ...(await original<typeof import('../screen/standing-data')>()),
  usePartnerRead: () => ({ state: 'none' }),
}));

import { MoveMoneySheet } from './MoveMoneySheet';

const sheet = () => renderToString(<MoveMoneySheet start="deposit" onClose={() => {}} />).replace(/<!-- -->/g, '');

describe('Deposit with an empty wallet (#15447)', () => {
  // Catches: a newcomer with nothing in the wallet meeting 0.00 with no key and no reason.
  it('says the money already in the trading account is ready to trade, with the way to the desk', () => {
    Object.assign(state, { wallet: '0', free: '25' });
    const page = sheet();
    expect(page).toContain('Your wallet has no USDC to deposit');
    expect(page).toContain('>25 USDC is already in your trading account, ready to trade.');
    expect(page).toMatch(/href="\/trade\/futures"[^>]*>(?:<[^>]*>)*Open the desk/);
  });

  it('says how to get money into the wallet when the trading account is empty too', () => {
    Object.assign(state, { wallet: '0', free: '0' });
    const page = sheet();
    expect(page).toContain('Send USDC on Arbitrum Sepolia test network to your wallet first, then deposit it here.');
    expect(page).toContain(OWNER);
    expect(page).toContain('Copy address');
  });

  it('says nothing of the kind when the wallet holds money or could not be read', () => {
    for (const wallet of ['10', null]) {
      Object.assign(state, { wallet, free: '25' });
      expect(sheet()).not.toContain('move-wallet-empty');
      expect(sheet()).toContain('aria-label="Keypad"');
    }
  });
});
