// @vitest-environment happy-dom
// The routed review (several venues, J-derivatives-28) holds an opening order as the single and split reviews do: past an
// advisory daily loss limit Confirm waits for "open it anyway", and it names the order's side, a limit's price and the
// stop and target typed, which Confirm then attaches to the order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { chooseType, ticketField } from './ticket.test-util';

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
// The routed review is the real one; the venues strip and the leverage routes are not what this file checks.
vi.mock('./VenueRoutes', async (original) => ({
  ...(await original<typeof import('./VenueRoutes')>()),
  VenueRoutes: () => null,
  PrimaryLeverageRoutes: () => null,
}));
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
  routes: true,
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

/** The router's answer: the order goes to `venueId`, the only venue that lists it. */
function route(venueId: string, displayName: string) {
  return {
    symbol: 'BTC-PERP',
    side: 'buy',
    amount: '0.01',
    quoteAsset: 'USDC',
    chosen: {
      venueId,
      displayName,
      test: true,
      shownBest: null,
      preview: { venueId, ...PREVIEW },
      cost: {
        venueId,
        fillsNow: '0',
        averagePrice: null,
        fillsWhole: false,
        notional: '580',
        knownFees: '0.058',
        total: '580.058',
        unknownFees: [],
      },
    },
    others: [],
    excluded: [],
    reason: 'only_venue',
    at: ASOF,
  };
}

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
  routePreview.mockReset().mockResolvedValue({ ok: true, data: route('hyperliquid', 'TEST Venue') });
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
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const routedReview = () => document.querySelector<HTMLElement>('[data-testid="venue-route-review"]');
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
  await chooseType('Limit');
  type(ticketField('Price'), '58000');
  type(ticketField('Size (BTC)'), size);
}

/** An advisory limit of 100 USDC, already reached today. */
const REACHED = {
  venue: { id: 'hyperliquid', name: 'TEST Venue', test: true },
  owner: '0x1111111111111111111111111111111111111111',
  asset: 'USDC',
  active: { mode: 'advisory', limit: '100' },
  pending: null,
  today: { loss: '120', since: '2026-11-25T00:00:00Z', asOf: ASOF, resetsAt: '2026-11-26T00:00:00Z', reached: true },
};

const RESTING = {
  kind: 'outcome',
  clientOrderId: '0x0e17',
  outcome: { definite: true, accepted: true, order: { status: 'open', filled: '0', venueClientOrderId: '0x0e17' } },
};

describe('the routed review waits for the daily loss limit like the single and split reviews (#13005 1)', () => {
  it('past an advisory limit, Confirm waits for "open it anyway" and sends nothing; ticked, the order is sent once', async () => {
    loss.view = REACHED;
    run.mockResolvedValue(RESTING);
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    const sheet = routedReview()!;
    const hold = sheet.querySelector<HTMLElement>('[data-testid="daily-loss-confirm"]');
    expect(hold?.dataset.limit).toBe('100');
    const confirm = button(sheet, 'Open long');
    expect(confirm.disabled).toBe(true);
    await press(confirm);
    expect(run).not.toHaveBeenCalled();
    await act(async () => hold!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button(routedReview()!, 'Open long').disabled).toBe(false);
    await press(button(routedReview()!, 'Open long'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'buy', reduceOnly: false });
    expect(run.mock.calls[0]![1]).toMatchObject({ venueId: 'hyperliquid' });
  });

  it('a tier the routed preview names without a leverage still shows its tick, so Confirm is never held with nothing to press', async () => {
    const tiered = route('hyperliquid', 'TEST Venue');
    const riskTier = { current: 1, projected: 2, maxLeverageBps: 50000, maintenanceRate: '0.02', confirmRequired: true };
    tiered.chosen.preview = { ...tiered.chosen.preview, value: { ...PREVIEW.value, perpetual: { riskTier } } } as never;
    routePreview.mockResolvedValue({ ok: true, data: tiered });
    run.mockResolvedValue(RESTING);
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    const tick = routedReview()!.querySelector<HTMLElement>('[data-testid="venue-tier-confirm"]');
    expect(tick).not.toBeNull();
    expect(button(routedReview()!, 'Open long').disabled).toBe(true);
    await act(async () => tick!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(button(routedReview()!, 'Open long'));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("the desk's own tier estimate holds an order routed to the primary venue, never one routed to another", async () => {
    // TEST tiers on the primary venue's BTC-PERP: 0.01 at 58000 is 580 notional, past tier 1's 500.
    const tiers = [
      { fromNotional: '0', maxLeverageBps: 100000, maintenanceRate: '0.01' },
      { fromNotional: '500', maxLeverageBps: 50000, maintenanceRate: '0.02' },
    ];
    mockState.markets = [{ ...BTC, triggerSources: ['mark'], marginTiers: { known: true, value: tiers } }];
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    expect(routedReview()!.querySelector('[data-testid="venue-tier-confirm"]')).not.toBeNull();
    expect(button(routedReview()!, 'Open long').disabled).toBe(true);
    act(() => root!.unmount());
    root = null;
    routePreview.mockResolvedValue({ ok: true, data: route('other-venue', 'TEST Other Venue') });
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    expect(routedReview()!.querySelector('[data-testid="venue-tier-confirm"]')).toBeNull();
    expect(button(routedReview()!, 'Open long').disabled).toBe(false);
  });

  it('a reduce-only routed order is never held', async () => {
    loss.view = REACHED;
    render();
    await limitLong();
    await act(async () => ticket().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(button(ticket(), 'Review long'));
    expect(routedReview()!.querySelector('[data-testid="daily-loss-confirm"]')).toBeNull();
    expect(button(routedReview()!, 'Open long').disabled).toBe(false);
  });

  it('a blocking limit the venue refuses at prepare is named in the routed review', async () => {
    loss.view = { ...REACHED, active: { mode: 'blocking', limit: '100' } };
    run.mockResolvedValue({ kind: 'refused', code: 'trade.daily_loss_limit_reached', message: 'TEST refusal' });
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    await press(button(routedReview()!, 'Open long'));
    expect(routedReview()!.querySelector<HTMLElement>('[data-testid="daily-loss-refused"]')?.dataset.resetsAt).toBe('2026-11-26T00:00:00Z');
  });
});

describe('the routed review names the whole order it sends, and Confirm attaches its exits (#13005 2)', () => {
  it("a limit's routed review says its side, its price, and the stop and target it attaches", async () => {
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    type(ticketField('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    const sheet = routedReview()!;
    expect(row(sheet, 'side')?.textContent).toBe('Long');
    expect(row(sheet, 'limit-price')?.textContent).toBe('58,000 USDC');
    expect(row(sheet, 'stop_loss')?.textContent).toBe('56000 USDC, attached to this order once you confirm it');
    expect(row(sheet, 'take_profit')?.textContent).toBe('95000 USDC, attached to this order once you confirm it');
  });

  it('Confirm attaches each exit the review named to the routed order, once', async () => {
    run.mockResolvedValue(RESTING);
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    type(ticketField('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    // Typed on the ticket after the review opened: not what the review named, so not what is attached.
    type(ticketField('Stop loss (optional)'), '50000');
    await press(button(routedReview()!, 'Open long'));
    await act(async () => {});
    expect(createProtection.mock.calls.map(([req]) => [req.kind, req.triggerPrice, req.side, req.quantity])).toEqual([
      ['stop_loss', '56000', 'sell', '0.01'],
      ['take_profit', '95000', 'sell', '0.01'],
    ]);
    expect(createProtection.mock.calls.every(([req]) => req.attachTo === run.mock.calls[0]![0].clientOrderKey)).toBe(true);
  });

  it('routed to a venue other than the primary, each exit row says it is not sent, and none is attached', async () => {
    routePreview.mockResolvedValue({ ok: true, data: route('other-venue', 'TEST Other Venue') });
    run.mockResolvedValue(RESTING);
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    const sheet = routedReview()!;
    expect(row(sheet, 'stop_loss')?.dataset.sent).toBe('no');
    expect(row(sheet, 'stop_loss')?.textContent).toBe(
      '56000 USDC: not sent, a stop loss or take profit is not set on TEST Other Venue from this ticket',
    );
    await press(button(sheet, 'Open long'));
    await act(async () => {});
    expect(run).toHaveBeenCalledTimes(1);
    expect(createProtection).not.toHaveBeenCalled();
  });
});

describe('the routed review keeps the order key off the screen (#14084)', () => {
  it('shows neither the order key nor the wallet address; the retry promise reads in plain words, and the order is sent under that key', async () => {
    run.mockResolvedValue(RESTING);
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    const sheet = routedReview()!;
    expect(sheet.textContent).not.toContain('0x1111111111111111111111111111111111111111');
    const line = row(sheet, 'client-id')!;
    const key = line.dataset.orderKey!;
    expect(key).toContain('0x1111111111111111111111111111111111111111');
    expect(sheet.textContent).not.toContain(key);
    expect(line.previousElementSibling?.textContent).toBe('Sent once');
    expect(line.textContent).toBe('Held under one order id: a retry can’t place it twice');
    await press(button(sheet, 'Open long'));
    expect(run.mock.calls[0]![0].clientOrderKey).toBe(key);
  });
});
