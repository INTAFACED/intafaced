// @vitest-environment happy-dom
// The futures order review never shows the order's own key or the wallet address in it: the key is
// order:<wallet>:<contract>:<draft>, so a screenshot or a screen share of a review would carry the address. The retry
// promise reads in plain words, and the order sent is still the one the review holds, under the same key.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderIntent, VenueMarket, VenuePreview, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, OWNER, preview, bestPrices, run } = vi.hoisted(() => ({
  ASOF: '2026-12-03T00:00:00Z',
  OWNER: '0xabcdef0123456789abcdef0123456789abcdef01',
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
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
    useOwner: () => OWNER,
    useVenueAccount: () => ({
      balances: empty,
      positions: empty,
      openOrders: empty,
      fills: empty,
      approval: { data: { asOf: ASOF, value: '0.5' }, failure: null, reload: vi.fn() },
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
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
  run.mockReset();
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

const PREVIEW: VenuePreview = {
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
};

describe('the futures review keeps the order key off the screen', () => {
  it('shows neither the order key nor the wallet address; the retry promise reads in plain words', async () => {
    const sheet = await openLimitReview(PREVIEW);
    expect(preview.mock.calls[0]![0]).toBe(OWNER);
    const key = (preview.mock.calls[0]![1] as OrderIntent & { kind: 'place_order' }).clientOrderKey;
    // The key the review holds is the one with the wallet in it: what must not be drawn.
    expect(key).toContain(OWNER);
    const shown = sheet.textContent ?? '';
    expect(shown).not.toContain(key);
    expect(shown.toLowerCase()).not.toContain(OWNER.toLowerCase());
    expect(shown).not.toMatch(/order:/);
    const line = sheet.querySelector<HTMLElement>('[data-line="client-id"]')!;
    expect(line.previousElementSibling?.textContent).toBe('Sent once');
    expect(line.textContent).toBe('A retry can’t place it twice');
    // Off screen, the line still names the order this review sends.
    expect(line.dataset.orderKey).toBe(key);
  });

  it('sends the order under the key the review was previewed with', async () => {
    run.mockResolvedValue({ kind: 'rejected', detail: 'TEST' });
    const sheet = await openLimitReview(PREVIEW);
    const key = (preview.mock.calls[0]![1] as OrderIntent & { kind: 'place_order' }).clientOrderKey;
    const confirm = [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Open long')!;
    await act(async () => confirm.click());
    expect(run).toHaveBeenCalled();
    expect((run.mock.calls[0]![0] as { clientOrderKey: string }).clientOrderKey).toBe(key);
  });
});
