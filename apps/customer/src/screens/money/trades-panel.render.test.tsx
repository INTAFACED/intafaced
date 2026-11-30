import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { VenueMode } from '../../features/trade/use-venue-mode';
import type { VenueFill } from '../../features/trade/venue-api';

const state: { mode: VenueMode; owner: string | null; fills: VenueFill[] } = {
  mode: { mode: 'off' },
  owner: null,
  fills: [],
};

vi.mock('../../features/trade/use-venue-mode', () => ({
  useVenueMode: () => state.mode,
}));

vi.mock('../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <div data-mock="venue-frame">{children}</div>,
    WalletBar: () => <div data-mock="wallet-bar" />,
    useOwner: () => state.owner,
    useVenueAccount: () => ({
      balances: { data: null, failure: null, loading: false },
      openOrders: { data: { venueId: 'test', asOf: '2026-11-24T12:00:00.000Z', value: [] }, failure: null, loading: false },
      fills: { data: null, failure: null, loading: false },
      positions: { data: null, failure: null, loading: false },
      reload: () => undefined,
    }),
    useVenueActions: () => ({
      run: async () => ({ kind: 'rejected' as const }),
      resend: async () => ({ kind: 'rejected' as const }),
      keptSignature: () => undefined,
    }),
    useVenueApi: () => ({}),
  };
});

vi.mock('../../shared/resource', () => ({
  useResource: () => ({
    resource: {
      status: 'ready' as const,
      data: { fills: { venueId: 'test', asOf: '2026-11-24T12:00:00.000Z', value: state.fills }, orders: [] },
    },
    reload: () => undefined,
  }),
}));

vi.mock('../../features/session/session', () => ({
  useSession: () => ({ userId: 'u-1' }),
}));

vi.mock('../trade/desk/data', () => ({
  useOpenOrders: () => ({ status: 'ready' as const, data: [] }),
  useClosedOrders: () => ({ status: 'ready' as const, data: [] }),
  useDeskMarkets: () => ({ status: 'ready' as const, data: [] }),
  useFills: () => ({ status: 'ready' as const, data: [] }),
  useRefreshPrivate: () => () => undefined,
}));

import { TradesPanel } from './TradeTabs';

const ON: VenueMode = {
  mode: 'on',
  status: {
    enabled: true,
    available: true,
    venue: { id: 'test-sim', displayName: 'TEST venue', proofLevel: 'simulator' },
    test: true,
    chainId: 84532,
    deposit: null,
    builder: null,
  },
  reload: () => undefined,
};

const FILL: VenueFill = {
  fillId: 'f-1',
  venueClientOrderId: '0x11111111111111111111111111111111',
  symbol: 'BTC-USDC',
  side: 'buy',
  price: '50000',
  amount: '0.01',
  role: 'taker',
  venueFee: '0.2',
  builderFee: '0.05',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2026-11-24T12:00:00.000Z',
};

describe('Activity Trades tab on the launch model', () => {
  it('offers Export CSV above the venue trades shown', () => {
    state.mode = ON;
    state.owner = '0x00000000000000000000000000000000000000a1';
    state.fills = [FILL];
    const html = renderToString(<TradesPanel />);
    expect(html).toContain('data-testid="money-venue-trades"');
    expect(html).toContain('data-testid="money-export"');
    expect(html).toContain('Export CSV');
    expect(html.indexOf('data-testid="money-export"')).toBeLessThan(html.indexOf('data-testid="venue-fills"'));
  });

  it('keeps Export CSV with no wallet connected', () => {
    state.mode = ON;
    state.owner = null;
    state.fills = [];
    const html = renderToString(<TradesPanel />);
    expect(html).toContain('data-testid="money-export"');
    expect(html).toContain('Export CSV');
  });
});
