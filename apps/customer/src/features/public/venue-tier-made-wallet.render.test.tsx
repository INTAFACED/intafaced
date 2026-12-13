import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { VenueMode } from '../trade';

const MADE = '0x00000000000000000000000000000000000000aa';
const made = vi.hoisted(() => ({ address: null as string | null }));

vi.mock('../protocol', async (importOriginal) => {
  const real = await importOriginal<typeof import('../protocol')>();
  const disconnected = {
    status: 'disconnected',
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
  return {
    ...real,
    WalletProvider: ({ children }: { children: unknown }) => children,
    useWallet: () => disconnected,
    useEmbeddedWalletAddress: () => made.address,
  };
});
vi.mock('../trade', async (importOriginal) => {
  const real = await importOriginal<typeof import('../trade')>();
  return {
    ...real,
    useVenueApi: () => ({
      feeTier: () => new Promise(() => undefined),
      fills: () => new Promise(() => undefined),
      staking: () => new Promise(() => undefined),
    }),
  };
});

const { WithVenueTier } = await import('./FeesPage');
const { TierHero } = await import('./FeesPanels');
const MODE = { mode: 'on', status: { enabled: true, available: true, chainId: 998 }, reload: () => undefined } as VenueMode;
const hero = () =>
  renderToString(
    <WithVenueTier mode={MODE}>
      {(reads) => <TierHero read={reads.tier} paid={reads.paid} fees={null} onVip={() => undefined} />}
    </WithVenueTier>,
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
