// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../venue-api';
import type { RunAction } from './VenueKit';

// Read-only venue screens take the trading wallet from `useTradingAddress()` (connected wallet, else the signed-in
// person's made INTAFACED wallet), so a made wallet is read without asking to connect a browser wallet first.
const MADE = '0x00000000000000000000000000000000000000aa';
const CONNECTED = '0x00000000000000000000000000000000000000bb';
const walletState = vi.hoisted(() => ({
  connected: null as string | null,
  /** The connected wallet is on another network than the venue signs on (the WalletBar offers Switch network). */
  wrongNetwork: false,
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
            chainId: walletState.wrongNetwork ? 84532 : 998,
            guard: walletState.wrongNetwork
              ? { ok: false, observed: 84532, configured: 998 }
              : { ok: true, observed: 998, configured: 998 },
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
const { AllVenuesPositions } = await import('../positions/AllVenuesPositions');
// The venue status the desk hands its Positions panel (the same venue as the mocked venue door's).
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'simulator' },
  test: true,
  chainId: 998,
  builder: null,
};
const run: RunAction = () => new Promise(() => undefined);
const positionsPanel = () => <AllVenuesPositions status={STATUS} run={run} />;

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

  // A made wallet connected on another network than the venue signs on: reading signs nothing, so the desk's Positions
  // panel still draws the positions table (a panic flatten starts there), and only its actions wait for Switch network.
  it('the Positions panel (All venues) reads positions for a made wallet connected on another network', () => {
    walletState.connected = MADE;
    walletState.wrongNetwork = true;
    walletState.made = MADE;
    walletState.polledKeys = [];
    const html = renderToString(positionsPanel());
    walletState.wrongNetwork = false;
    expect(html).not.toContain('Connect the wallet that owns your venue accounts to see their positions.');
    expect(html).toContain('data-testid="positions-all"');
    expect(walletState.polledKeys.some((k) => k.startsWith(`positions:${MADE}:`))).toBe(true);
  });

  it('the Positions panel (All venues) reads positions for a made INTAFACED wallet with no browser wallet connected', () => {
    walletState.connected = null;
    walletState.made = MADE;
    walletState.polledKeys = [];
    const html = renderToString(positionsPanel());
    expect(html).toContain('data-testid="positions-all"');
    expect(walletState.polledKeys.some((k) => k.startsWith(`positions:${MADE}:`))).toBe(true);
  });

  it('the Positions panel (All venues) asks to connect only when there is no trading wallet at all', () => {
    walletState.connected = null;
    walletState.made = null;
    const html = renderToString(positionsPanel());
    expect(html).toContain('Connect the wallet that owns your venue accounts to see their positions.');
  });
});
