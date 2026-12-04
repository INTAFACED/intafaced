// @vitest-environment happy-dom
// The futures review says the whole order and holds it as a single order is held: a split never drops the stop
// loss or take profit typed, a split waits for the daily loss limit's "open it anyway" like a single order, and the review
// names the side, a limit's price and the stop and target it attaches, from the order it sends.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, routePreview, run, createProtection, loss } = vi.hoisted(() => ({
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
  run: vi.fn(),
  createProtection: vi.fn(),
  /** The person's daily loss limit as the desk reads it; null: never set. */
  loss: { view: null as unknown },
}));

// ETH-PERP's book sits far from BTC-PERP's, so a worst price carried over from the other contract shows.
const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

// The daily loss limit's read (J-derivatives-35), as the test sets it.
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => (loss.view === null ? { status: 'empty' } : { status: 'ready', data: loss.view }),
}));
// The module's own useFreshAsOf and useFreshStep stay: the desk's panels read their clocks through them.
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
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      routePreview,
      createProtection,
      protectionAgent: async () => ({ ok: true, data: { approved: true } }),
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
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null, PrimaryLeverageRoutes: () => null }));
vi.mock('./VenueProtect', async (original) => ({
  ...(await original<typeof import('./VenueProtect')>()),
  useExitSigner: () => () => ({ signer: { role: 'agent', address: '0x2222222222222222222222222222222222222222' } }),
  useSignPrepared: () => async () => ({ kind: 'outcome', outcome: { definite: true, accepted: true } }),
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

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  // The cap of 0.005 BTC an order splits a 0.01 order in two; the venue judges triggers on its mark.
  mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  loss.view = null;
  preview.mockReset().mockResolvedValue({ ok: true, data: PREVIEW });
  routePreview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  run.mockReset();
  createProtection.mockReset().mockResolvedValue({ ok: true, data: { restsOn: 'venue' } });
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
const splitReview = () => document.querySelector<HTMLElement>('[data-testid="venue-split-review"]');
const offer = () => host.querySelector<HTMLElement>('[data-testid="venue-split-offer"]');
const row = (scope: HTMLElement, line: string) => scope.querySelector<HTMLElement>(`[data-line="${line}"]`);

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

/** Limit, 58000, 0.01 under a mark of 90000: one order on BTC-PERP, or two on a market capped at 0.005 an order. */
async function limitLong(size = '0.01') {
  await press(button(typesGroup(), 'Limit'));
  type(field('Price'), '58000');
  type(field('Size (BTC)'), size);
}
const capped = () => (mockState.markets = [{ ...BTC, triggerSources: ['mark'], maxOrderQty: '0.005' }]);

/** An advisory limit of 100 USDC, already reached today. */
const REACHED = {
  venue: { id: 'hyperliquid', name: 'TEST Venue', test: true },
  owner: '0x1111111111111111111111111111111111111111',
  asset: 'USDC',
  active: { mode: 'advisory', limit: '100' },
  pending: null,
  today: { loss: '120', since: '2026-11-25T00:00:00Z', asOf: ASOF, resetsAt: '2026-11-26T00:00:00Z', reached: true },
};

describe('a split order never drops the stop loss or take profit typed (#12923 1)', () => {
  it('with a stop typed, the split is not offered and the ticket says why; nothing is previewed or sent', async () => {
    capped();
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    type(field('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    expect(offer()).toBeNull();
    const refusal = ticket().querySelector<HTMLElement>('[data-code="trade.venue.order_above_venue_max"]');
    expect(refusal?.textContent).toBe(
      'Order exceeds TEST Venue’s max order limit (0.005 BTC). It could go as 2 orders, but a split order carries no stop loss or take profit, so it is not offered while one is typed. Clear them to place it as 2 orders and protect the position afterwards, or lower the size to the limit. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('with a take profit typed, the same', async () => {
    capped();
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    type(field('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    expect(offer()).toBeNull();
    expect(ticket().textContent).toContain('a split order carries no stop loss or take profit');
  });

  it('with the exits cleared, the split is offered again', async () => {
    capped();
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    type(field('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    type(field('Stop loss (optional)'), '');
    await press(button(ticket(), 'Review long'));
    expect(button(offer()!, 'Place as 2 orders')).toBeDefined();
  });
});

describe('a split order waits for the daily loss limit like a single order (#12923 2)', () => {
  it('past an advisory limit, Confirm waits for "open it anyway"; ticked, the split is sent once', async () => {
    capped();
    loss.view = REACHED;
    run.mockResolvedValue({ kind: 'outcome', outcome: { definite: true, accepted: true, legs: [] } });
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    await press(button(ticket(), 'Review long'));
    await press(button(offer()!, 'Place as 2 orders'));
    const sheet = splitReview()!;
    const hold = sheet.querySelector<HTMLElement>('[data-testid="daily-loss-confirm"]');
    expect(hold?.dataset.limit).toBe('100');
    const confirm = button(sheet, 'Open long');
    expect(confirm.disabled).toBe(true);
    await press(confirm);
    expect(run).not.toHaveBeenCalled();
    await act(async () => hold!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button(splitReview()!, 'Open long').disabled).toBe(false);
    await press(button(splitReview()!, 'Open long'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_orders' });
  });

  it('a reduce-only split is never held', async () => {
    capped();
    loss.view = REACHED;
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    await act(async () => ticket().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(button(ticket(), 'Review long'));
    await press(button(offer()!, 'Place as 2 orders'));
    expect(splitReview()!.querySelector('[data-testid="daily-loss-confirm"]')).toBeNull();
    expect(button(splitReview()!, 'Open long').disabled).toBe(false);
  });
});

describe('the review names the whole order it sends (#12923 3)', () => {
  it("a limit's review says its side, its price, and the stop and target it attaches", async () => {
    render();
    await limitLong();
    type(field('Stop loss (optional)'), '56000');
    type(field('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    const sheet = review()!;
    expect(row(sheet, 'side')?.textContent).toBe('Long');
    expect(row(sheet, 'limit-price')?.textContent).toBe('58,000 USDC');
    expect(row(sheet, 'stop_loss')?.textContent).toBe('56000 USDC, attached to this order once you confirm it');
    expect(row(sheet, 'take_profit')?.textContent).toBe('95000 USDC, attached to this order once you confirm it');
  });

  it("a short's review says short, and a market order's names no limit price", async () => {
    render();
    await press(button(ticket(), 'Short'));
    type(field('Size (BTC)'), '0.01');
    await press(button(ticket(), 'Review short'));
    const sheet = review()!;
    expect(row(sheet, 'side')?.textContent).toBe('Short');
    expect(row(sheet, 'limit-price')).toBeNull();
    expect(row(sheet, 'worst-price')).not.toBeNull();
  });

  it('a reduce-only review says its typed stop is not sent', async () => {
    render();
    await limitLong();
    type(field('Stop loss (optional)'), '56000');
    await act(async () => ticket().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(button(ticket(), 'Review long'));
    expect(row(review()!, 'stop_loss')?.textContent).toBe('56000 USDC: not sent, a reduce-only order carries no stop loss or take profit');
  });

  it('Confirm attaches the stop the review named, not one typed on the ticket since', async () => {
    run.mockResolvedValue({
      kind: 'outcome',
      clientOrderId: '0x0e17',
      outcome: { definite: true, accepted: true, order: { status: 'open', filled: '0', venueClientOrderId: '0x0e17' } },
    });
    render();
    await limitLong();
    type(field('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    type(field('Stop loss (optional)'), '50000');
    await press(button(review()!, 'Open long'));
    await act(async () => {});
    expect(createProtection.mock.calls.map(([req]) => [req.kind, req.triggerPrice])).toEqual([['stop_loss', '56000']]);
  });

  it('the split review says its limit price', async () => {
    capped();
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    await press(button(ticket(), 'Review long'));
    await press(button(offer()!, 'Place as 2 orders'));
    expect(row(splitReview()!, 'limit-price')?.textContent).toBe('58,000 USDC');
  });
});
