// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Read-only venue screens take the trading wallet from `useTradingAddress()` (connected wallet, else the signed-in
// person's made INTAFACED wallet), so a made wallet is read without asking to connect a browser wallet first.
const MADE = '0x00000000000000000000000000000000000000aa';
const CONNECTED = '0x00000000000000000000000000000000000000bb';
const walletState = vi.hoisted(() => ({
  connected: null as string | null,
  made: null as string | null,
  polledKeys: [] as string[],
}));

vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  return {
    ...real,
    WalletProvider: ({ children }: { children: unknown }) => children,
    useWallet: () =>
      walletState.connected
        ? {
            status: 'connected',
            wallets: [],
            connected: null,
            address: walletState.connected,
            chainId: 998,
            guard: { ok: true, observed: 998, configured: 998 },
            problem: null,
            connect: async () => undefined,
            disconnect: () => undefined,
            switchNetwork: async () => undefined,
          }
        : {
            status: 'disconnected',
            wallets: [],
            connected: null,
            address: null,
            chainId: null,
            guard: null,
            problem: null,
            connect: async () => undefined,
            disconnect: () => undefined,
            switchNetwork: async () => undefined,
          },
    useEmbeddedWalletAddress: () => walletState.made,
    usePolled: (_fn: unknown, key: string) => {
      walletState.polledKeys.push(key);
      return { data: null, failure: null, loading: true, reload: () => undefined };
    },
  };
});

vi.mock('../use-venue-mode', () => ({
  useVenueMode: () => ({
    mode: 'on',
    status: {
      enabled: true,
      available: true,
      venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
      test: true,
      chainId: 998,
      deposit: null,
      builder: null,
    },
    reload: () => undefined,
  }),
}));

vi.mock('../../session/session', () => ({
  useSession: () => ({ userId: 'u-1', api: { call: () => new Promise(() => undefined) } }),
  useApi: () => ({ call: () => new Promise(() => undefined) }),
}));

vi.mock('../../../data/hooks', async (original) => ({
  ...(await original<typeof import('../../../data/hooks')>()),
  useDataEnv: () => ({
    api: { call: () => new Promise(() => undefined) },
    poller: {
      source: (_key: string, _fn: unknown) => ({
        get: () => ({ status: 'loading' as const }),
        subscribe: () => () => undefined,
        refresh: () => undefined,
      }),
      recordExternalRequest: () => undefined,
    },
  }),
  useSource: () => ({ status: 'loading' as const }),
}));

const { JournalRoom } = await import('../journal/JournalRoom');
const { RiskRules } = await import('../risk/RiskRules');

describe('read-only venue rooms: one trading wallet hook (connected, else made INTAFACED wallet)', () => {
  it('JournalRoom reads closed trades for a made INTAFACED wallet with no browser wallet connected', () => {
    walletState.connected = null;
    walletState.made = MADE;
    walletState.polledKeys = [];
    const html = renderToString(<JournalRoom path="/trade/journal" />);
    expect(html).not.toContain('Connect your wallet to see your closed trades.');
    expect(walletState.polledKeys.some((k) => k.startsWith(`journal:${MADE}:`))).toBe(true);
  });

  it('JournalRoom prefers the connected wallet when both connected and made wallets exist', () => {
    walletState.connected = CONNECTED;
    walletState.made = MADE;
    walletState.polledKeys = [];
    renderToString(<JournalRoom path="/trade/journal" />);
    expect(walletState.polledKeys.some((k) => k.startsWith(`journal:${CONNECTED}:`))).toBe(true);
    expect(walletState.polledKeys.some((k) => k.startsWith(`journal:${MADE}:`))).toBe(false);
  });

  it('RiskRules reads the daily loss rule for a made INTAFACED wallet with no browser wallet connected', () => {
    walletState.connected = null;
    walletState.made = MADE;
    const html = renderToString(<RiskRules />);
    expect(html).not.toContain('data-testid="daily-loss-connect"');
  });
});
