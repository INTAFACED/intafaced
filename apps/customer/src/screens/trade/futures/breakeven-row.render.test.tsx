// @vitest-environment happy-dom
// A position row answers its own press of Breakeven: with two positions, the second row's press is answered, refused or
// accepted, in the second row and nowhere else on the desk. Every figure is TEST.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, breakeven } = vi.hoisted(() => ({
  ASOF: '2026-12-01T00:00:00Z',
  mockState: { markets: [], positions: [] } as { markets: unknown[]; positions: unknown[] },
  breakeven: vi.fn(),
}));
vi.mock('../../../features/protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/venue-wallet/connect-wallet')>()),
  useConnectWallet: () => async () => ({ ok: true }),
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
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({ breakeven }),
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
  mockState.positions = [{ ...ETH_LONG, symbol: 'BTC-PERP', entryPrice: '90000', markPrice: '90000' }, ETH_LONG];
  breakeven.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const row = (symbol: string) => host.querySelector<HTMLElement>(`[data-testid="venue-positions"] tr[data-symbol="${symbol}"]`)!;
const notes = () => [...host.querySelectorAll<HTMLElement>('[data-testid="breakeven-note"]')];
async function pressBreakeven(symbol: string) {
  await act(async () => row(symbol).querySelector<HTMLButtonElement>(`button[aria-label="Breakeven ${symbol}"]`)!.click());
}

describe('Breakeven is answered on the row it was pressed on (#13408)', () => {
  it('pressed on the second of two positions, its refusal and then its acceptance show in that row only', async () => {
    root = createRoot(host);
    act(() =>
      root!.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />),
    );
    breakeven.mockResolvedValueOnce({ ok: false, code: 'trade.protection_wrong_side', message: 'TEST the mark has not passed it' });
    await pressBreakeven('ETH-PERP');
    expect(breakeven.mock.calls[0]![0]).toMatchObject({ symbol: 'ETH-PERP' });
    expect(notes()).toHaveLength(1);
    expect(row('ETH-PERP').contains(notes()[0]!)).toBe(true);
    expect(notes()[0]!.dataset).toMatchObject({ tone: 'bad', code: 'trade.protection_wrong_side' });
    expect(notes()[0]!.textContent).toBe('TEST the mark has not passed it');

    breakeven.mockResolvedValueOnce({
      ok: true,
      data: { steps: [], next: 'done', triggerPrice: '3002.1', entryPrice: '3000', closeFeeBps: '3' },
    });
    await pressBreakeven('ETH-PERP');
    expect(notes()).toHaveLength(1);
    expect(row('ETH-PERP').contains(notes()[0]!)).toBe(true);
    expect(notes()[0]!.dataset.tone).toBe('good');
    expect(notes()[0]!.textContent).toContain('Your stop rests at breakeven, 3,002.1');
  });
});
