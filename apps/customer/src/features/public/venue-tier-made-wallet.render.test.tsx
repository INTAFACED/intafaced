import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VenueMode } from '../trade';
import { TestResourceProvider } from '../../shared/resource';
import { TestWalletProvider } from '../protocol';
import { WithVenueTier } from './FeesPage';
import { TierHero } from './FeesPanels';
import { TestSessionProvider } from '../session';

const MADE = '0x00000000000000000000000000000000000000aa';
const made = { address: null as string | null };
const disconnected = {
  status: 'disconnected' as const,
  wallets: [{ info: { uuid: 'u', name: 'INTAFACED wallet', icon: '', rdns: 'test.intafaced' }, provider: {} }],
  connected: null,
  address: null,
  chainId: null,
  guard: null,
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
};
const MODE = { mode: 'on', status: { enabled: true, available: true, chainId: 998 }, reload: () => undefined } as VenueMode;
const sessionApi = { rest: () => new Promise(() => undefined) };
const hero = () =>
  renderToString(
    <TestResourceProvider
      value={(_load, key) =>
        key.startsWith('embedded-wallet-address:')
          ? {
              resource: {
                status: 'ready',
                data: (made.address ? { wallet: { address: made.address } } : { wallet: null }) as never,
              },
              reload: () => undefined,
            }
          : { resource: { status: 'loading' }, reload: () => undefined }
      }
    >
      <TestWalletProvider value={disconnected}>
        <TestSessionProvider value={{ userId: null, api: sessionApi }}>
          <WithVenueTier mode={MODE}>
            {(reads) => <TierHero read={reads.tier} paid={reads.paid} fees={null} onVip={() => undefined} />}
          </WithVenueTier>
        </TestSessionProvider>
      </TestWalletProvider>
    </TestResourceProvider>,
  );

describe('My fee tier: a made INTAFACED wallet', () => {
  it('reads the tier for the made wallet, with no ask to connect it again', () => {
    made.address = MADE;
    const html = hero();
    expect(html).not.toContain('Connect INTAFACED wallet');
    expect(html).toContain(`data-tier-owner="made"`);
    expect(html).toContain(MADE);
    expect(html).toContain('Reading your tier');
  });

  it('with no wallet made, it still offers the wallets this browser has', () => {
    made.address = null;
    const html = hero();
    expect(html).toContain('Connect INTAFACED wallet');
    expect(html).not.toContain('data-tier-owner');
    expect(html).not.toContain('Reading your tier');
  });
});
