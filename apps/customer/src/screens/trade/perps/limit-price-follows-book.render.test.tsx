// @vitest-environment happy-dom
// An untouched Limit price on the perp desk follows the book: after a review is closed, after the side changes, and
// posted only at the near side it rests at; a price the person typed never changes by itself; and what a review names is
// what it sends, even when the book moves between the press and the venue's answer.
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
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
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
  // As /trade/perps draws it (perps/index.tsx): its own desk ticket.
  act(() =>
    mounted.render(
      <DeskViewProvider value={{ hideBalances: false, orders, perpDeskTicketBeforeCutover: true }}>
        <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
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

const line = (name: string) => review()!.querySelector<HTMLElement>(`[data-line="${name}"]`)!;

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

const priceBox = () => field('Price');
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

describe('an untouched Limit price after a review', () => {
  it('review, close, change side and review again: the new side’s best price is shown, reviewed and sent', async () => {
    render();
    await type('Size (BTC)', '0.01');
    expect(priceBox().value).toBe('90000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'limit', price: '90000' });
    await press(review()!, 'Back');
    expect(review()).toBeNull();
    // The book moves after the review: the price the person never typed follows it.
    bookAt('90090', '90100');
    expect(priceBox().value).toBe('90100');
    await press(ticket(), 'Short');
    expect(priceBox().value).toBe('90090');
    await press(ticket(), 'Review short');
    expect(previewed(1)).toMatchObject({ side: 'sell', type: 'limit', price: '90090' });
    expect(line('order-value').dataset.value).toBe('900.9');
    await confirm('Open short');
    expect(sent()).toMatchObject({ kind: 'place_order', side: 'sell', price: '90090' });
  });

  it('a book that moves between the press and the answer is not a changed ticket: the review opens and sends the price pressed', async () => {
    render();
    await type('Size (BTC)', '0.01');
    let answer!: (value: unknown) => void;
    const answered = preview.getMockImplementation();
    preview.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await press(ticket(), 'Review long');
    bookAt('90090', '90100');
    expect(priceBox().value).toBe('90100');
    await act(async () => answer(await answered!()));
    expect(review()).not.toBeNull();
    expect(previewed(0)).toMatchObject({ side: 'buy', price: '90000' });
    expect(line('order-value').dataset.value).toBe('900');
    await confirm('Open long');
    expect(sent()).toMatchObject({ kind: 'place_order', side: 'buy', price: '90000' });
  });

  it('a price the person typed never changes by itself: not at review, not when the book moves, not when the side changes', async () => {
    render();
    await type('Size (BTC)', '0.01');
    await type('Price', '89000');
    await press(ticket(), 'Review long');
    await press(review()!, 'Back');
    bookAt('90090', '90100');
    await press(ticket(), 'Short');
    expect(priceBox().value).toBe('89000');
    await press(ticket(), 'Review short');
    expect(previewed(1)).toMatchObject({ side: 'sell', price: '89000' });
  });

  it('Post only by default: the price rests at the near side, the bid to buy and the ask to sell, and that is what is sent', async () => {
    render({ timeInForce: 'ALO' });
    expect(host.querySelector('[data-testid="venue-ticket-tif"]')?.getAttribute('data-value')).toBe('ALO');
    await type('Size (BTC)', '0.01');
    expect(priceBox().value).toBe('89990');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', price: '89990' });
    await press(review()!, 'Back');
    await press(ticket(), 'Short');
    expect(priceBox().value).toBe('90000');
    await press(ticket(), 'Review short');
    expect(previewed(1)).toMatchObject({ side: 'sell', price: '90000' });
    await confirm('Open short');
    expect(sent()).toMatchObject({ kind: 'place_order', side: 'sell', price: '90000', timeInForce: 'ALO' });
  });
});
