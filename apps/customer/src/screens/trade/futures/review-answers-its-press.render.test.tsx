// @vitest-environment happy-dom
// A review answers only the ticket it was pressed on: a change to the ticket between the press and the venue's answer
// (side, type, size or price) drops the answer, for the single, routed and split reviews, so a review can never say
// "Open short" over a buy. Every word in a review comes from the order it sends.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, routePreview } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    /** Contracts whose best-price poll has not answered yet: only the fresh read at review knows their price. */
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  routePreview: vi.fn(),
}));

// ETH-PERP's book sits far from BTC-PERP's, so a worst price carried over from the other contract shows.
const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

// The daily loss limit's read (J-derivatives-35) needs a session, which this desk has none of: the limit reads as off.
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
    if (key.startsWith('best:') && !mockState.unpolled.includes(key.slice('best:'.length)))
      return {
        data: {
          asOf: ASOF,
          value: { symbol: key.slice('best:'.length), ...bestOf(key.slice('best:'.length)) },
          slippageCapBps: { known: true, value: '50' },
        },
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
    useVenueAccount: () => ({ balances: empty, positions: empty, openOrders: empty, fills: empty, reload: vi.fn() }),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      routePreview,
      markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
    }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
// The routed review shows the words it is handed and the side of the order it would send.
vi.mock('./VenueRoutes', () => ({
  RoutedReview: ({ title, confirmLabel, intent }: { title: string; confirmLabel: string; intent: { side: string } }) => (
    <div data-testid="routed-review" data-side={intent.side}>
      <h2>{title}</h2>
      <button type="button">{confirmLabel}</button>
    </div>
  ),
  VenueRoutes: () => null,
  PrimaryLeverageRoutes: () => null,
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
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
  lotSize: '0.001',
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

const PREVIEW = {
  asOf: ASOF,
  value: {
    symbol: 'BTC-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: '5.8' },
    role: 'maker',
    venueFee: { known: true, value: { asset: 'USDC', amount: '0.058' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
    perpetual: {
      leverageBps: 100000,
      marginMode: 'isolated',
      initialMargin: { known: true, value: '5.8' },
      liquidationPrice: { known: false },
    },
  },
};
const ROUTE = { side: 'buy', venues: [] };

/** An answer the test holds back until it says, so the ticket can change between the press and the answer. */
function heldBack() {
  let answer!: (value: unknown) => void;
  const promise = new Promise((resolve) => (answer = resolve));
  return { promise, answer };
}

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  preview.mockReset();
  routePreview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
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

function render(status: VenueUp = STATUS) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />));
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => ticket().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const typesGroup = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');
const shown = (text: string) => document.body.textContent?.includes(text) ?? false;

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
  });
}
async function answer(held: { answer: (value: unknown) => void }, value: unknown) {
  await act(async () => {
    held.answer(value);
  });
}

/** Limit, 58000, 0.01: the ticket the issue's repro pressed Review long on. */
async function limitLong() {
  await press(button(typesGroup(), 'Limit'));
  type(field('Price'), '58000');
  type(field('Size (BTC)'), '0.01');
}

// Each change the person can make between pressing Review and the venue's answer.
const changes: Array<[string, () => Promise<void> | void]> = [
  ['side', () => press(button(ticket(), 'Short'))],
  ['type', () => press(button(typesGroup(), 'Market'))],
  ['size', () => type(field('Size (BTC)'), '0.02')],
  ['price', () => type(field('Price'), '57000')],
];

describe('a review answers only the ticket it was pressed on (#12938)', () => {
  it('opens the review of an unchanged ticket, every word from the order it sends', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await answer(held, { ok: true, data: PREVIEW });
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', amount: '0.01', price: '58000' });
    expect(review()).not.toBeNull();
    expect(shown('Review: open long')).toBe(true);
    expect(button(review()!, 'Open long')).toBeDefined();
    expect(shown('Open short')).toBe(false);
  });

  for (const [what, change] of changes) {
    it(`drops a late answer when the ${what} changed after the press: no review opens, nothing can be sent`, async () => {
      render();
      await limitLong();
      const held = heldBack();
      preview.mockReturnValueOnce(held.promise);
      await press(button(ticket(), 'Review long'));
      await change();
      await answer(held, { ok: true, data: PREVIEW });
      expect(review()).toBeNull();
      expect(shown('Review: open')).toBe(false);
    });
  }

  it('drops a late refusal for a ticket since changed: the refusal named another order', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Short'));
    await answer(held, { ok: false, code: 'trade.venue.unavailable', message: 'TEST refusal for the long' });
    expect(shown('TEST refusal for the long')).toBe(false);
  });

  it('after a dropped answer, the next press reviews the ticket as it is now, and its words say short', async () => {
    render();
    await limitLong();
    const held = heldBack();
    preview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Short'));
    await answer(held, { ok: true, data: PREVIEW });
    preview.mockResolvedValueOnce({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review short'));
    expect(preview.mock.calls[1]![1]).toMatchObject({ side: 'sell' });
    expect(shown('Review: open short')).toBe(true);
    expect(button(review()!, 'Open short')).toBeDefined();
  });

  it('the routed review: a late route for a ticket since changed opens nothing; an unchanged one says the side it sends', async () => {
    render({ ...STATUS, routes: true });
    await limitLong();
    const late = heldBack();
    routePreview.mockReturnValueOnce(late.promise);
    await press(button(ticket(), 'Review long'));
    await press(button(ticket(), 'Short'));
    await answer(late, { ok: true, data: ROUTE });
    expect(host.querySelector('[data-testid="routed-review"]')).toBeNull();

    const held = heldBack();
    routePreview.mockReturnValueOnce(held.promise);
    await press(button(ticket(), 'Review short'));
    await answer(held, { ok: true, data: { ...ROUTE, side: 'sell' } });
    const routed = host.querySelector<HTMLElement>('[data-testid="routed-review"]')!;
    expect(routed.dataset.side).toBe('sell');
    expect(routed.textContent).toBe('Review: open shortOpen short');
  });

  it('the split review: a late answer for a ticket since changed opens nothing, and a stale offer is withdrawn', async () => {
    mockState.markets = [{ ...BTC, maxOrderQty: '0.005' }];
    render({ ...STATUS, ordersPerAction: 2 });
    await limitLong();
    preview.mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review long'));
    const offer = () => host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]');
    expect(offer()).not.toBeNull();

    // The offer's parts are previewed one by one; the side changes before they answer.
    const held = heldBack();
    preview.mockReset();
    preview.mockReturnValueOnce(held.promise).mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(offer()!, 'Place as 2 orders'));
    await press(button(ticket(), 'Short'));
    await answer(held, { ok: true, data: PREVIEW });
    expect(preview).toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-split-review"]')).toBeNull();
    // The offer was for a long: with the ticket now short it is gone, so it cannot open a review of the other side.
    expect(offer()).toBeNull();
  });

  it('the split review of an unchanged ticket names the side its orders send', async () => {
    mockState.markets = [{ ...BTC, maxOrderQty: '0.005' }];
    render({ ...STATUS, ordersPerAction: 2 });
    await press(button(ticket(), 'Short'));
    await limitLong();
    preview.mockResolvedValue({ ok: true, data: PREVIEW });
    await press(button(ticket(), 'Review short'));
    await press(button(host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]')!, 'Place as 2 orders'));
    const split = document.querySelector<HTMLElement>('[data-testid="venue-split-review"]');
    expect(split).not.toBeNull();
    expect(preview.mock.calls.every(([, order]) => (order as { side: string }).side === 'sell')).toBe(true);
    expect(shown('Review split: 2 orders (short)')).toBe(true);
    expect(button(split!, 'Open short')).toBeDefined();
  });
});
