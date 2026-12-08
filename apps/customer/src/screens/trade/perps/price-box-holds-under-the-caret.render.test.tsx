// @vitest-environment happy-dom
// A price box the person has stepped into stops following the book. An untouched price follows the book: a limit's the
// best price it meets, a Market worst price that price plus the slippage cap. Once the person is in the box it holds
// what it showed, so the book moving never redraws the text under their caret, where the next keys would join on to
// the new price and send a price nobody typed (a limit long typed as 90 going as 100.390, crossing the ask and filling
// at once). A browser types into a box as Playwright's fill does: it selects the text, then types in a second step.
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

const priceBox = (label: 'Price' | 'Worst price (slippage limit)') => field(label);
/** The book moves: the ticket's poll answers with it on the next draw, and the review's fresh read too. */
function bookAt(bid: string, ask: string) {
  mockState.best = { bid, ask };
  render();
}
const previewed = (n: number) => preview.mock.calls[n]![1] as { side: string; type: string; price: string };

async function pickType(kind: 'limit' | 'market') {
  const types = host.querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
  if (types.dataset.value === kind) return;
  await act(async () => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => types.querySelector<HTMLElement>(`[data-type="${kind}"]`)!.click());
  expect(types.dataset.value).toBe(kind);
}

/** The person steps into the box and its text is selected, as a browser's fill does first. */
async function stepInto(input: HTMLInputElement) {
  await act(async () => {
    input.focus();
    input.select();
  });
}
/** Keys typed over the box's selection (or at its caret), as a browser's fill does second. */
async function typeOver(input: HTMLInputElement, text: string) {
  await act(async () => {
    const at = input.selectionStart ?? input.value.length;
    const to = input.selectionEnd ?? at;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, input.value.slice(0, at) + text + input.value.slice(to));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('a price box the person is in holds what it showed while the book moves', () => {
  it('a limit: the best ask moves between stepping in and typing, and the order goes at the price typed', async () => {
    render();
    await type('Size (BTC)', '1');
    await pickType('limit');
    const box = priceBox('Price');
    // Untouched, it follows the book: the best ask a buy meets.
    expect(box.value).toBe('90000');
    await stepInto(box);
    bookAt('90990', '91000');
    // The person is in the box: it keeps what it showed, with its selection, and does not follow the ask to 91000.
    expect(box.value).toBe('90000');
    await typeOver(box, '89000');
    expect(box.value).toBe('89000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'limit', price: '89000' });
  });

  it('a Market worst price: the book moves between stepping in and typing, and the order goes at the worst price typed', async () => {
    render();
    await type('Size (BTC)', '1');
    await pickType('market');
    const box = priceBox('Worst price (slippage limit)');
    // 90000 × 1.005 = 90450.
    expect(box.value).toBe('90450');
    await stepInto(box);
    bookAt('90990', '91000');
    expect(box.value).toBe('90450');
    await typeOver(box, '95000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '95000' });
  });

  it('a Market worst price stepped into before the book is read: the first read lands outside the box, and the order goes at the worst price typed', async () => {
    // Stepped into empty, the box must not take the book's first read under the caret, or the keys typed next join on
    // to it (60100 typed after 60310 landed goes as 6031060100).
    mockState.unpolled = ['BTC-PERP'];
    render();
    await type('Size (BTC)', '1');
    await pickType('market');
    const box = priceBox('Worst price (slippage limit)');
    expect(box.value).toBe('');
    await stepInto(box);
    mockState.unpolled = [];
    render();
    expect(box.value).toBe('');
    await typeOver(box, '95000');
    expect(box.value).toBe('95000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '95000' });
  });

  it('a box stepped into before the book is read and left empty follows the book again', async () => {
    mockState.unpolled = ['BTC-PERP'];
    render();
    await pickType('market');
    const box = priceBox('Worst price (slippage limit)');
    await stepInto(box);
    mockState.unpolled = [];
    render();
    expect(box.value).toBe('');
    await act(async () => box.blur());
    expect(box.value).toBe('90450');
  });

  it('a box never stepped into still follows the book', async () => {
    render();
    await type('Size (BTC)', '1');
    await pickType('limit');
    bookAt('90990', '91000');
    expect(priceBox('Price').value).toBe('91000');
  });
});
