// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../venue-api';
import type { RunAction } from './VenueKit';
import { TestSessionProvider } from '../../session';
import { TestVenueProvider } from './venue.testkit';

const MADE = '0x00000000000000000000000000000000000000aa';
const walletState = vi.hoisted(() => ({
  connected: null as string | null,
  wrongNetwork: false,
  made: null as string | null,
  polledKeys: [] as string[],
  loaders: {} as Record<string, (signal: AbortSignal) => Promise<unknown>>,
}));

const positionsAsked = vi.hoisted(() => (at: { venueId?: string } = {}) => {
  const venueId = at.venueId ?? 'venue-a';
  return { ok: true, data: { venueId, value: [{ symbol: `${venueId}:BTC-PERP` }], asOf: '2026-12-01T00:00:00.000Z' } };
});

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
    usePolled: (fn: (signal: AbortSignal) => Promise<unknown>, key: string) => {
      walletState.polledKeys.push(key);
      walletState.loaders[key] = fn;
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

const { AllVenuesPositions } = await import('../positions/AllVenuesPositions');
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'simulator' },
  test: true,
  chainId: 998,
  builder: null,
};
const run: RunAction = () => new Promise(() => undefined);
const positionsPanel = () => (
  <TestVenueProvider
    api={{
      positions: async (_owner: string, _signal: AbortSignal, at?: { venueId?: string }) => positionsAsked(at),
      fills: async () => ({ ok: true, data: { venueId: '', value: [], asOf: '2026-12-01T00:00:00.000Z' } }),
    }}
  >
    <TestSessionProvider
      value={{
        userId: 'u-1',
        api: { call: () => new Promise(() => undefined) },
      }}
    >
      <AllVenuesPositions status={STATUS} run={run} />
    </TestSessionProvider>
  </TestVenueProvider>
);

describe('read-only venue rooms: one trading wallet hook (connected, else made INTAFACED wallet)', () => {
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

  // Catches: each venue's positions read without naming that venue, so one venue position shows under every venue; the venueId is optional in the call's type and no test listed two venues.
  it('the Positions panel (All venues) reads each venue’s positions from that venue alone', async () => {
    walletState.connected = null;
    walletState.made = MADE;
    walletState.loaders = {};
    const health = { state: 'up' };
    const two: VenueUp = {
      ...STATUS,
      venues: [
        { venueId: 'venue-a', displayName: 'TEST venue A', test: true, health },
        { venueId: 'venue-b', displayName: 'TEST venue B', test: true, health },
      ],
    };
    renderToString(
      <TestVenueProvider
        api={{
          positions: async (_owner: string, _signal: AbortSignal, at?: { venueId?: string }) => positionsAsked(at),
          fills: async () => ({ ok: true, data: { venueId: '', value: [], asOf: '2026-12-01T00:00:00.000Z' } }),
        }}
      >
        <TestSessionProvider
          value={{
            userId: 'u-1',
            api: { call: () => new Promise(() => undefined) },
          }}
        >
          <AllVenuesPositions status={two} run={run} />
        </TestSessionProvider>
      </TestVenueProvider>,
    );
    const load = walletState.loaders[`positions:${MADE}:venue-a,venue-b`]!;
    const read = (await load(new AbortController().signal)) as {
      data: Array<{ venue: { id: string }; positions: { value: Array<{ symbol: string }> } }>;
    };
    expect(read.data.map((r) => [r.venue.id, r.positions.value.map((p) => p.symbol)])).toEqual([
      ['venue-a', ['venue-a:BTC-PERP']],
      ['venue-b', ['venue-b:BTC-PERP']],
    ]);
  });
});
