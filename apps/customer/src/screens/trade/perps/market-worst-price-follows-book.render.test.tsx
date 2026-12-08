// @vitest-environment happy-dom
// A Market worst price on the perp desk that the person never typed follows the book: picked from the order type
// list, after Clear, after the side changes and after a review is closed, it is the best price it meets plus the 50 bps
// slippage cap up to the moment Review is pressed, and the review sends that. A worst price the person typed stays.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DeskOrderDefaults } from '@intafaced/contracts/desk-settings-preferences';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk, type DeskParts } from '../futures/VenueFuturesDesk';
import { DeskViewProvider } from '../futures/desk-view';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, run, held } = vi.hoisted(() => ({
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
  held: { positions: [] as unknown[] },
}));

// ETH-PERP's book sits far from BTC-PERP's, so a worst price carried over from the other contract shows.
const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

// The daily loss limit's read (J-derivatives-35) needs a session, which this desk has none of: the limit reads as off.
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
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
    useVenueAccount: () => ({
      balances: empty,
      positions: { ...empty, data: { asOf: ASOF, value: held.positions } },
      openOrders: empty,
      fills: empty,
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
      positions: async () => ({ ok: true, data: { asOf: ASOF, value: held.positions } }),
      openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: [] } }),
      protections: async () => ({ ok: true, data: { protections: [] } }),
    }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('../futures/VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('../futures/VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('../futures/VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('../futures/VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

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
  timeInForce: ['GTC', 'IOC', 'ALO'],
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

let host: HTMLDivElement;
let deskStatus: VenueUp = STATUS;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  deskStatus = STATUS;
  held.positions = [];
  preview.mockReset();
  run.mockReset();
  // The review reads the best price fresh: here it answers as the poll does.
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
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
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(orders: DeskOrderDefaults = {}) {
  const mounted = (root ??= createRoot(host));
  const frame = (p: DeskParts) => p.ticket;
  // As /trade/perps draws it (perps/index.tsx): the desk's one ticket.
  act(() =>
    mounted.render(
      <DeskViewProvider value={{ hideBalances: false, orders }}>
        <VenueFuturesDesk mode={{ mode: 'on', status: deskStatus, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
      </DeskViewProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => {
  const named = [...ticket().querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
  return document.getElementById(named.htmlFor) as HTMLInputElement;
};
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');

async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(scope: ParentNode, text: string) {
  await act(async () => button(scope, text)!.click());
}

const priceBox = () => field('Worst price (slippage limit)');
/** The book moves: the ticket's poll answers with it on the next draw, and the review's fresh read too. */
function bookAt(bid: string, ask: string) {
  mockState.best = { bid, ask };
  render();
}
const previewed = (n: number) => preview.mock.calls[n]![1] as { side: string; type: string; price: string; timeInForce?: string };
const sent = () => run.mock.calls.at(-1)![0] as { kind: string; side: string; price: string };
async function confirm(text: string) {
  run.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
  await press(review()!, text);
}

async function pickMarket() {
  const types = host.querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
  await act(async () => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => types.querySelector<HTMLElement>('[data-type="market"]')!.click());
  expect(types.dataset.value).toBe('market');
}

describe('an untouched Market worst price follows the book', () => {
  it('picked from the order type list: the book moves and the worst price moves with it, and the review sends the new one', async () => {
    render();
    await type('Size (BTC)', '0.01');
    await pickMarket();
    // 90000 × 1.005 = 90450: the best ask plus the 50 bps cap.
    expect(priceBox().value).toBe('90450');
    bookAt('90990', '91000');
    // 91000 × 1.005 = 91455.
    expect(priceBox().value).toBe('91455');
    // The book is held there: the worst price stays with it.
    render();
    expect(priceBox().value).toBe('91455');
    await press(ticket(), 'Review long');
    expect(ticket().querySelector('[data-code="trade.venue.worst_price_wrong_side"]')).toBeNull();
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '91455' });
    await confirm('Open long');
    expect(sent()).toMatchObject({ kind: 'place_order', side: 'buy', price: '91455' });
  });

  it('after Clear with Market picked: the worst price follows the book again', async () => {
    render();
    await pickMarket();
    await type('Size (BTC)', '0.01');
    await press(ticket(), 'Clear');
    expect(priceBox().value).toBe('90450');
    bookAt('91990', '92000');
    // 92000 × 1.005 = 92460.
    expect(priceBox().value).toBe('92460');
    await type('Size (BTC)', '0.01');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '92460' });
  });

  it('after a review is closed and after the side changes, the worst price still follows the book', async () => {
    render();
    await type('Size (BTC)', '0.01');
    await pickMarket();
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '90450' });
    await press(review()!, 'Back');
    bookAt('91990', '92000');
    expect(priceBox().value).toBe('92460');
    await press(ticket(), 'Review long');
    expect(ticket().querySelector('[data-code="trade.venue.worst_price_wrong_side"]')).toBeNull();
    expect(previewed(1)).toMatchObject({ side: 'buy', type: 'market', price: '92460' });
    await press(review()!, 'Back');
    await press(ticket(), 'Short');
    // 92000 bid × 0.995 = 91540: the best bid less the cap.
    bookAt('92000', '92010');
    expect(priceBox().value).toBe('91540');
    bookAt('90000', '90010');
    // 90000 × 0.995 = 89550.
    expect(priceBox().value).toBe('89550');
    await press(ticket(), 'Review short');
    expect(previewed(2)).toMatchObject({ side: 'sell', type: 'market', price: '89550' });
  });

  it('the book moves after the last poll: Review works the worst price out from its fresh read, never refusing its own bound', async () => {
    render();
    await type('Size (BTC)', '0.01');
    await pickMarket();
    expect(priceBox().value).toBe('90450');
    // The ask rises past the polled worst price before the next poll answers: only the read at the press knows it.
    mockState.best = { bid: '91990', ask: '92000' };
    await press(ticket(), 'Review long');
    expect(ticket().querySelector('[data-code="trade.venue.worst_price_wrong_side"]')).toBeNull();
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '92460' });
    await confirm('Open long');
    expect(sent()).toMatchObject({ kind: 'place_order', side: 'buy', price: '92460' });
  });

  it('a worst price the person typed stays when the book moves, and is the one reviewed', async () => {
    render();
    await type('Size (BTC)', '0.01');
    await pickMarket();
    await type('Worst price (slippage limit)', '95000');
    bookAt('91990', '92000');
    expect(priceBox().value).toBe('95000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '95000' });
    await press(review()!, 'Back');
    bookAt('92990', '93000');
    expect(priceBox().value).toBe('95000');
  });

  it('a size from risk on an untouched Market worst price is worked out at the bound sent, so the loss at the stop stays within the risk', async () => {
    // A TEST builder fee of 0.5 bps, so the size can be worked out after every fee.
    deskStatus = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' } };
    mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
    render();
    await pickMarket();
    await act(async () =>
      [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('More order options'))!.click(),
    );
    await act(async () => ticket().querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Size from my risk"]')!.click());
    const riskField = () =>
      document.getElementById(
        [...ticket().querySelectorAll('label')].find((l) => l.textContent?.includes('Loss at the stop (USDC)'))!.htmlFor,
      ) as HTMLInputElement;
    const risked = () => ticket().querySelector<HTMLElement>('[data-testid="venue-risk-size"]')!.dataset;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(riskField(), '12');
      riskField().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('Stop loss (optional)', '89000');
    const atPolled = risked().size!;
    // The ask rises before the next poll answers: only the read at the press knows the bound is now 92460.
    mockState.best = { bid: '91990', ask: '92000' };
    await press(ticket(), 'Review long');
    expect(ticket().querySelector('[role="alert"]')).toBeNull();
    const asked = preview.mock.calls[0]![1] as { price: string; amount: string };
    expect(asked.price).toBe('92460');
    // The size the ticket works out once its poll reads that same book: from the bound sent, never the polled one.
    render();
    expect(priceBox().value).toBe('92460');
    const atSent = risked();
    expect(asked.amount).toBe(atSent.size);
    expect(asked.amount).not.toBe(atPolled);
    expect(Number(atSent.loss)).toBeLessThanOrEqual(12);
  });

  // The size worked out at the last poll's bound never refuses a Market order whose worst price follows the
  // book; only the size at the fresh bound it sends is judged.
  it('a size from risk refused at the polled bound but whole at the fresh one is reviewed at the fresh one, never refused once', async () => {
    deskStatus = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' } };
    mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
    render();
    await pickMarket();
    await act(async () =>
      [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('More order options'))!.click(),
    );
    await act(async () => ticket().querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Size from my risk"]')!.click());
    const riskField = () =>
      document.getElementById(
        [...ticket().querySelectorAll('label')].find((l) => l.textContent?.includes('Loss at the stop (USDC)'))!.htmlFor,
      ) as HTMLInputElement;
    const risked = () => ticket().querySelector<HTMLElement>('[data-testid="venue-risk-size"]')!.dataset;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(riskField(), '1.2');
      riskField().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('Stop loss (optional)', '89000');
    // At the polled bound, 90450, a loss of 1.2 USDC at a stop of 89000 buys less than one 0.001 lot.
    expect(risked().reason).toBe('below_minimum');
    // The ask falls before the next poll answers: at the fresh bound, 89947, one lot loses less than 1.2 USDC.
    mockState.best = { bid: '89490', ask: '89500' };
    await press(ticket(), 'Review long');
    expect(ticket().querySelector('[role="alert"]')).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ type: 'market', price: '89947', amount: '0.001' });
  });
});
