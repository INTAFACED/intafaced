// @vitest-environment happy-dom
// An order against the position needs margin only for the part that opens. With a 0.5 long at 10x, a sell of
// 0.5 at 60,000 that is not reduce-only costs its 3 fee, not the 3,003 of a new 0.5 short; the ticket's estimated cost
// and the review's initial margin and total to commit say the same. Half of it, and one past it, show their own part.
// The venue's preview below prices margin for the whole size, as both venues' previews do.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueBalance, VenueMarket, VenuePosition, VenuePreview, VenueUp } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import { DeskViewProvider } from './desk-view';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, preview, bestPrices, held } = vi.hoisted(() => ({
  ASOF: '2026-12-03T00:00:00Z',
  /** The account as the venue answered it: set in `beforeAll` from a recorded run. */
  held: { balances: [] as VenueBalance[], positions: [] as VenuePosition[] },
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
        data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '59990', ask: '60010' }, slippageCapBps: { known: true, value: '50' } },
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
        data: { asOf: ASOF, value: held.balances },
        failure: null,
        reload: vi.fn(),
      },
      positions: { data: { asOf: ASOF, value: held.positions }, failure: null, reload: vi.fn() },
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
  tickSize: '1',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '0.5' },
  takerFeeBps: { known: true, value: '0.5' },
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

let host: HTMLDivElement;
let root: Root | null = null;
let parts: DeskParts | null = null;

beforeAll(async () => {
  // The venue's own answer: J-derivatives-03's account after its fifth action holds an ETH long. That recorded long,
  // moved onto this desk's market as a 0.5 long at 10x, is the position the sells below go against.
  const venue = await recordedVenueAccount('frozen-2026-12-04-J-derivatives-03', { afterWrites: 5 });
  const long = venue.positions.find((p) => p.side === 'long');
  if (!long) throw new Error('the recording holds no long after its fifth action');
  held.balances = venue.balances;
  held.positions = [{ ...long, symbol: XEXB.symbol, size: '0.5', leverageBps: 100_000 }];
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  preview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '59990', ask: '60010' }, slippageCapBps: { known: true, value: '50' } },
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

/** The venue's preview of a sell at 60,000: 10x margin on the whole size, 0.5 bps each fee, and a lock of both. */
function venuePreview(margin: string, fee: string, lock: string): VenuePreview {
  return {
    symbol: 'XEXB-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: lock },
    role: 'maker',
    venueFee: { known: true, value: { asset: 'USDC', amount: fee } },
    builderFee: { known: true, value: { asset: 'USDC', amount: fee } },
    perpetual: {
      leverageBps: 100_000,
      marginMode: 'isolated',
      initialMargin: { known: true, value: margin },
      liquidationPrice: { known: false },
    },
  };
}

async function sell(size: string, value: VenuePreview) {
  preview.mockResolvedValue({ ok: true, data: { asOf: ASOF, value } });
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      // As /trade/perps draws it: its own desk ticket, with the estimated cost.
      <DeskViewProvider value={{ hideBalances: false, orders: {}, perpDeskTicketBeforeCutover: true }}>
        <VenueFuturesDesk
          mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
          symbol="XEXB-PERP"
          frame={(p) => {
            parts = p;
            return p.ticket;
          }}
        />
      </DeskViewProvider>,
    ),
  );
  await act(async () => {
    parts!.toTicketOn(parts!.market)('sell', { size, price: '60000' });
  });
  const cost = document.querySelector<HTMLElement>('[data-testid="perps-ticket-cost"]')!;
  const sheet = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
  const line = (name: string) => sheet.querySelector(`[data-line="${name}"]`)?.textContent?.trim() ?? null;
  return { cost: cost.dataset.value ?? null, costText: cost.textContent?.trim(), margin: line('initial-margin'), total: line('total') };
}

describe('closing a position costs its fee, not the margin of opening one (#12979)', () => {
  it('the 0.5 long sold in full: 3, where the margin of a new 0.5 short would make it 3,003', async () => {
    const shown = await sell('0.5', venuePreview('3000', '1.5', '3003'));
    expect(shown).toEqual({ cost: '3', costText: '3.00 USDC', margin: '0', total: '3 USDC' });
  });

  it('half of it: its own 1.5 fee, no margin', async () => {
    const shown = await sell('0.25', venuePreview('1500', '0.75', '1501.5'));
    expect(shown).toEqual({ cost: '1.5', costText: '1.50 USDC', margin: '0', total: '1.5 USDC' });
  });

  it('past it, to a 0.25 short: the margin of that 0.25 only, 1,500, and the whole 4.5 fee', async () => {
    const shown = await sell('0.75', venuePreview('4500', '2.25', '4504.5'));
    expect(shown).toEqual({ cost: '1504.5', costText: '1,504.50 USDC', margin: '1,500', total: '1,504.5 USDC' });
  });
});
