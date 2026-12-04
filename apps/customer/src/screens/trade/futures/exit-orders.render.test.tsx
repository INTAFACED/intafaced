// @vitest-environment happy-dom
// The ticket's take profit and stop loss are trigger orders that rest on the venue (J-derivatives-34 #3, J-derivatives-03 #4).
// An opening order never goes out carrying a stop or target the venue cannot rest on its market: the review refuses it
// before anything is sent, naming why. And once an entry fills, its stop is placed before its target, so a target the
// venue refuses never leaves the position without its stop.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, run, createProtection } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    /** Contracts whose best-price poll has not answered yet: only the fresh read at review knows their price. */
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
  createProtection: vi.fn(),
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
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      createProtection,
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
// The exit orders are signed by the desk's session key; here each is prepared to rest on the engine, so nothing is signed.
vi.mock('./VenueProtect', async (original) => ({
  ...(await original<typeof import('./VenueProtect')>()),
  useExitSigner: () => () => ({ signer: { kind: 'wallet' } }),
  useSignPrepared: () => vi.fn(),
}));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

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

const MARK_TRIGGERS: VenueMarket = { ...BTC, triggerSources: ['mark'] };
const NO_TRIGGERS: VenueMarket = { ...BTC, triggerSources: [] };

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [MARK_TRIGGERS];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockReset();
  preview.mockResolvedValue({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '9.045' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.027' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '9.045' },
          liquidationPrice: { known: false },
        },
      },
    },
  });
  run.mockReset();
  run.mockResolvedValue({
    kind: 'outcome',
    reused: false,
    clientOrderId: 'TEST-1',
    nonce: 1,
    outcome: { definite: true, accepted: true, order: { venueClientOrderId: 'TEST-1', status: 'filled', filled: '0.001' } },
  });
  createProtection.mockReset();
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
    mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => ticket().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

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
const typesGroup = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

async function marketLongWithExits() {
  render();
  await press(button(typesGroup(), 'Market'));
  type(field('Size (BTC)'), '0.001');
  type(field('Take profit (optional)'), '92000');
  type(field('Stop loss (optional)'), '89000');
  await press(button(ticket(), 'Review long'));
}

describe('an opening order never goes out with a stop or target the venue cannot rest', () => {
  it('refuses at review, naming the venue and market, when the venue rests no trigger order there; nothing is sent', async () => {
    mockState.markets = [NO_TRIGGERS];
    await marketLongWithExits();
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.trigger_source_unset"]');
    expect(refusal?.textContent).toBe(
      'TEST Venue rests no take profit or stop loss on BTC-PERP: it judges no trigger order there. Clear them to open without one. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="venue-review"]')).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('reviews the same order with no stop or target typed', async () => {
    mockState.markets = [NO_TRIGGERS];
    render();
    await press(button(typesGroup(), 'Market'));
    type(field('Size (BTC)'), '0.001');
    await press(button(ticket(), 'Review long'));
    expect(ticket().querySelector('[data-code="trade.trigger_source_unset"]')).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
  });
});

describe('a filled entry gets its stop before its target', () => {
  it('places the stop loss first, so a refused take profit leaves the stop resting', async () => {
    createProtection.mockImplementation(async (req: { kind: string }) =>
      req.kind === 'take_profit'
        ? { ok: false, message: 'TEST: the venue refused the take profit', code: 'trade.venue.refused' }
        : { ok: true, data: { restsOn: 'engine', protection: {} } },
    );
    await marketLongWithExits();
    await press(button(document, 'Open long'));
    expect(run).toHaveBeenCalledTimes(1);
    const kinds = createProtection.mock.calls.map(([req]) => (req as { kind: string }).kind);
    expect(kinds).toEqual(['stop_loss', 'take_profit']);
    expect(createProtection.mock.calls[0]![0]).toMatchObject({
      kind: 'stop_loss',
      side: 'sell',
      quantity: '0.001',
      triggerPrice: '89000',
      triggerSource: 'mark',
    });
  });
});
