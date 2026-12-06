// @vitest-environment happy-dom
// Limit review total to commit: when the venue locks more while an order is open than initial margin plus estimated
// fees (for instance a resting maker limit whose lock holds the taker-fee reserve), Total to commit matches the
// venue's lock and explains the extra hold; when the lock is no higher, Total to commit is margin plus fees with no note.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePreview, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, preview, bestPrices } = vi.hoisted(() => ({
  ASOF: '2026-12-03T00:00:00Z',
  preview: vi.fn(),
  bestPrices: vi.fn(),
}));

vi.mock('../../../shared/hold-in-view', () => ({ holdInView: vi.fn(() => () => {}) }));
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    if (key === 'venue-markets') return { data: { asOf: ASOF, value: [XEXB] }, failure: null, reload: vi.fn() };
    if (key === 'venue-gated-list') {
      return {
        data: { asOf: ASOF, value: [{ symbol: 'XEXB-PERP', open: true, code: null, message: null, blockers: [] }] },
        failure: null,
        reload: vi.fn(),
      };
    }
    if (key.startsWith('best:')) {
      return {
        data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '99.9', ask: '100.1' }, slippageCapBps: { known: true, value: '50' } },
        failure: null,
        reload: vi.fn(),
      };
    }
    if (key.startsWith('lev:')) {
      return {
        data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', leverageBps: 100_000, marginMode: 'isolated' as const } },
        failure: null,
        reload: vi.fn(),
      };
    }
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
      balances: {
        data: { asOf: ASOF, value: [{ asset: 'USDC', free: '2500', locked: '0', total: '2500' }] },
        failure: null,
        reload: vi.fn(),
      },
      positions: empty,
      openOrders: empty,
      fills: empty,
      approval: { data: { asOf: ASOF, value: '0.5' }, failure: null, reload: vi.fn() },
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({ preview, bestPrices, markets: async () => ({ ok: true, data: { asOf: ASOF, value: [XEXB] } }) }),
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
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: { address: '0x116d8f7751e72306d499dd61ae826e46a726c632', feeBps: '0.5' },
  test: true,
  routes: false,
};

const XEXB: VenueMarket = {
  symbol: 'XEXB-PERP',
  kind: 'perpetual',
  baseAsset: 'XEXB',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.1',
  lotSize: '0.1',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '100' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;
let parts: DeskParts | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  preview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '99.9', ask: '100.1' }, slippageCapBps: { known: true, value: '50' } },
  });
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <VenueFuturesDesk
        mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
        symbol="XEXB-PERP"
        frame={(p) => {
          parts = p;
          return p.ticket;
        }}
      />,
    ),
  );
}

async function openLimitReview(value: VenuePreview) {
  preview.mockResolvedValue({ ok: true, data: { asOf: ASOF, value } });
  render();
  await act(async () => {
    parts!.toTicketOn(parts!.market)('buy', { size: '0.2', price: '95' });
  });
  return document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
}

const lineText = (sheet: HTMLElement, name: string) => sheet.querySelector(`[data-line="${name}"]`)?.textContent?.trim() ?? null;

describe('limit review total to commit', () => {
  it('matches the venue lock when it exceeds margin plus maker fees, and explains the extra hold', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9095' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    expect(lineText(sheet, 'lock')).toBe('1.9095 USDC');
    expect(lineText(sheet, 'total')).toBe('1.9095 USDC');
    expect(lineText(sheet, 'total-note')).toBe(
      'Includes 0.0057 USDC more locked by the venue while open (1.9038 USDC margin and estimated fees).',
    );
  });

  it('shows margin plus fees with no extra-hold note when the venue lock is no higher', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    expect(lineText(sheet, 'lock')).toBe('1.9 USDC');
    expect(lineText(sheet, 'total')).toBe('1.9038 USDC');
    expect(lineText(sheet, 'total-note')).toBeNull();
  });

  // J-derivatives-01 #6: the sheet scrolls on a desk-sized screen, so every figure that commits money comes straight
  // after the fees and before the order's own rows; Total to commit was last and fell below the sheet's fold.
  it('leads with the fees, margin, liquidation, leverage and total, before the order rows', async () => {
    const sheet = await openLimitReview({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    const order = [...sheet.querySelectorAll<HTMLElement>('dl > div > dd[data-line], dl > div > dd > [data-line]')].map(
      (e) => e.dataset.line,
    );
    expect(order.slice(0, 7)).toEqual(['lock', 'venue-fee', 'builder-fee', 'initial-margin', 'liquidation', 'leverage', 'total']);
    expect(order.indexOf('total')).toBeLessThan(order.indexOf('market'));
  });
});
