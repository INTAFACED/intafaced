// @vitest-environment happy-dom
// A position row closes on its own contract, whatever contract the desk shows: with the chart on BTC-PERP, Close 40% on
// the ETH-PERP row sends a reduce-only order for ETH-PERP rounded to ETH-PERP's lot, and names the close in ETH. A size
// rounded to BTC-PERP's lot (0.0212) is off ETH-PERP's lot, and the venue refuses it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, run, bestPrices } = vi.hoisted(() => ({
  ASOF: '2026-12-01T00:00:00Z',
  mockState: { markets: [], positions: [] } as { markets: unknown[]; positions: unknown[] },
  run: vi.fn(),
  bestPrices: vi.fn(),
}));

vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
    if (key === 'venue-gated-list')
      return {
        data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
        failure: null,
        reload: vi.fn(),
      };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  const empty = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => '0x1111111111111111111111111111111111111111',
    useVenueAccount: () => ({
      balances: empty,
      positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
      openOrders: empty,
      fills: empty,
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({ preview: vi.fn(), bestPrices }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  closeSlippageBps: 50,
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize: '0.0001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '90000' },
  funding: { known: false },
};
const ETH: VenueMarket = {
  ...BTC,
  symbol: 'ETH-PERP',
  baseAsset: 'ETH',
  tickSize: '0.1',
  lotSize: '0.001',
  mark: { known: true, value: '3000' },
};

const ETH_LONG = {
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.053',
  entryPrice: '3000',
  markPrice: '3000',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '15.9',
  leverageBps: 100000,
  liquidationPrice: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC, ETH];
  mockState.positions = [ETH_LONG];
  run.mockReset();
  run.mockResolvedValue({ kind: 'refused', code: 'test', message: 'TEST', beforeWallet: true });
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, bid: '2999', ask: '3000' }, slippageCapBps: { known: true, value: '50' } },
  }));
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

describe('a position row closes on its own contract while the desk shows another', () => {
  it('Close 40% on the ETH-PERP row, with the desk on BTC-PERP, sends 0.021 ETH-PERP and names the close in ETH', async () => {
    root = createRoot(host);
    const mounted = root;
    act(() => mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" />));
    const row = host.querySelector<HTMLElement>('[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"]')!;
    expect(row).not.toBeNull();
    const close = [...row.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close"] button')].find(
      (b) => b.textContent?.trim() === 'Close 40%',
    )!;
    await act(async () => {
      close.click();
    });
    expect(run).toHaveBeenCalledTimes(1);
    // 40% of 0.053 is 0.0212, rounded down to ETH-PERP's lot of 0.001.
    expect(run.mock.calls[0]![0]).toMatchObject({
      kind: 'place_order',
      symbol: 'ETH-PERP',
      side: 'sell',
      amount: '0.021',
      reduceOnly: true,
    });
    expect(row.querySelector('[data-testid="venue-close-outcome"]')?.textContent).toContain('Close of 0.021 ETH');
    // The size column names no single asset: the ETH row never sits under "Size (BTC)".
    const sizeHead = [...host.querySelectorAll('[data-testid="venue-positions"] th')].map((th) => th.textContent);
    expect(sizeHead).not.toContain('Size (BTC)');
  });
});
