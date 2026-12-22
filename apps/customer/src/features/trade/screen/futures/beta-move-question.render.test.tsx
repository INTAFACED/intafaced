// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TRADER = '0x2222222222222222222222222222222222222222';
const at = '2026-12-03T00:00:00Z';
const mockState: { owner: string | null; trading: string | null; fills: Record<string, unknown[]> } = {
  owner: null,
  trading: TRADER,
  fills: {},
};
const read = (value: unknown[]) => ({ data: { asOf: at, value }, failure: null, reload: vi.fn() });

vi.mock('../../../../app/beta-volt', async (original) => ({
  ...(await original<typeof import('../../../../app/beta-volt')>()),
  betaRooms: () => [],
}));
vi.mock('../../../../app/BetaMoveQuestion', () => ({ BetaMoveQuestion: () => <section data-testid="beta-move-question" /> }));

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
const render = () =>
  act(() =>
    root.render(
      <TestVenueProvider
        owner={mockState.owner}
        risk
        wallet={{}}
        resource={(_load, key) =>
          key.startsWith('embedded-wallet-address:') && mockState.trading
            ? { resource: { status: 'ready', data: { wallet: { address: mockState.trading } } as never }, reload: vi.fn() }
            : { resource: { status: 'loading' }, reload: vi.fn() }
        }
        account={{ balances: read([]), positions: read([]), openOrders: read([]), approval: read([]) }}
        actions={{ run: vi.fn(), resend: vi.fn() }}
        api={{}}
        read={(_fn: unknown, key: string) => {
          if (key.startsWith('f:')) {
            const addr = key.slice(2);
            return read(addr && addr !== 'null' ? (mockState.fills[addr] ?? []) : []);
          }
          if (key === 'venue-markets') return { data: { asOf: at, value: [perp('BTC-PERP')] }, failure: null, reload: vi.fn() };
          if (key === 'venue-gated-list') return { data: { asOf: at, value: [] }, failure: null, reload: vi.fn() };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
const question = () => host.querySelector('[data-testid="beta-move-question"]');

describe('the beta closing question on the futures desk (#12614)', () => {
  it('asks a tester who traded even while their wallet is on another network than the venue’s', () => {
    mockState.fills = { [TRADER]: [FILL] };
    render();
    expect(host.querySelector('[data-testid="venue-ticket-step"]')).not.toBeNull();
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

  it('asks a tester on the venue’s network who has a fill, from the desk’s own reads', () => {
    mockState.owner = TRADER;
    mockState.trading = null;
    mockState.fills = { [TRADER]: [OPEN_FILL, FILL] };
    render();
    expect(question()).not.toBeNull();
  });
});
