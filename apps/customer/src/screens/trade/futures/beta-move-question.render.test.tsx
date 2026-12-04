// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The beta's closing question is asked once the tester has closed a trade (a fill with a realised P&L), whichever network
 * their wallet is on. The beta walk's tester traded, then the desk saw the wallet on another network and hid the question.
 * An opening fill alone asks nothing yet.
 */
const TRADER = '0x2222222222222222222222222222222222222222';
const at = '2026-12-03T00:00:00Z';
const mockState: { owner: string | null; trading: string | null; fills: Record<string, unknown[]> } = {
  owner: null,
  trading: TRADER,
  fills: {},
};
const read = (value: unknown[]) => ({ data: { asOf: at, value }, failure: null, reload: vi.fn() });

vi.mock('../../../app/beta-volt', async (original) => ({
  ...(await original<typeof import('../../../app/beta-volt')>()),
  betaRooms: () => [],
}));
vi.mock('../../../app/BetaMoveQuestion', () => ({ BetaMoveQuestion: () => <section data-testid="beta-move-question" /> }));
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) =>
    key === 'venue-markets'
      ? { data: { asOf: at, value: [perp('BTC-PERP')] }, failure: null, reload: vi.fn() }
      : key === 'venue-gated-list'
        ? { data: { asOf: at, value: [] }, failure: null, reload: vi.fn() }
        : { data: null, failure: null, reload: vi.fn() },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    // The signing owner: the wallet on the venue's network, else none.
    useOwner: () => mockState.owner,
    // The trading wallet for read-only views: the INTAFACED wallet's address, whichever network it is on.
    useTradingAddress: () => mockState.trading,
    useVenueAccount: (address: string | null) => ({
      balances: read([]),
      positions: read([]),
      openOrders: read([]),
      fills: read(address ? (mockState.fills[address] ?? []) : []),
      approval: read([]),
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({}),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 421614,
  builder: null,
  test: true,
  routes: false,
} as VenueUp;
function perp(symbol: string): VenueMarket {
  return {
    symbol,
    kind: 'perpetual',
    baseAsset: symbol.split('-')[0]!,
    quoteAsset: 'USDC',
    orderTypes: ['market', 'limit'],
    timeInForce: ['GTC', 'IOC'],
    marginModes: ['isolated'],
    maxLeverageBps: 100000,
    tickSize: '0.1',
    lotSize: '0.01',
    makerFeeBps: { known: true, value: '1' },
    takerFeeBps: { known: true, value: '3' },
    listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
    oracleRule: { known: false },
    markRule: { known: false },
    tradingHours: { known: true, value: '24/7' },
    feed: { known: false },
    session: { known: false },
    contractSize: { known: true, value: '1' },
    mark: { known: true, value: '60000' },
    funding: { known: false },
  };
}
const OPEN_FILL = { symbol: 'BTC-PERP', side: 'buy', price: '60000', amount: '0.01', realisedPnl: null, filledAt: at };
const FILL = { symbol: 'BTC-PERP', side: 'sell', price: '60100', amount: '0.01', realisedPnl: '1', filledAt: at };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  mockState.owner = null;
  mockState.trading = TRADER;
  mockState.fills = {};
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = () => act(() => root.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" />));
const question = () => host.querySelector('[data-testid="beta-move-question"]');

describe('the beta closing question on the futures desk (#12614)', () => {
  it('asks a tester who traded even while their wallet is on another network than the venue’s', () => {
    mockState.fills = { [TRADER]: [FILL] };
    render();
    expect(host.querySelector('[data-testid="venue-wallet"]')).not.toBeNull();
    expect(question()).not.toBeNull();
  });

  it('does not ask a tester whose wallet has no order, position or fill', () => {
    render();
    expect(question()).toBeNull();
  });

  it('does not ask a tester whose only fill opened a position: no trade is closed yet', () => {
    mockState.owner = TRADER;
    mockState.fills = { [TRADER]: [OPEN_FILL] };
    render();
    expect(question()).toBeNull();
  });

  it('draws no phone Long and Short bar over the perp desk, whose chart and book carry their own', () => {
    mockState.owner = TRADER;
    act(() =>
      root.render(
        <VenueFuturesDesk
          mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
          symbol="BTC-PERP"
          frame={(parts) => <div data-testid="frame">{parts.blotter}</div>}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="frame"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-phone-bar"]')).toBeNull();
  });

  it('asks a tester on the venue’s network who has a fill, from the desk’s own reads', () => {
    mockState.owner = TRADER;
    mockState.trading = null;
    mockState.fills = { [TRADER]: [OPEN_FILL, FILL] };
    render();
    expect(question()).not.toBeNull();
  });
});
