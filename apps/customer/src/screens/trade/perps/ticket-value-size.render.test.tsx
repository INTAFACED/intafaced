// @vitest-environment happy-dom
// The perp desk's ticket takes its size in the base asset or as a value in the quote currency: the review names both, and
// the base size it names is the one sent, rounded down to the venue's step at the price the order is sent at.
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

let desk: DeskParts;

function render(orders: DeskOrderDefaults = {}) {
  const mounted = (root ??= createRoot(host));
  const frame = (p: DeskParts) => {
    desk = p;
    return p.ticket;
  };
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
const typesGroup = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

const line = (name: string) => review()!.querySelector<HTMLElement>(`[data-line="${name}"]`)!;
const alertText = () => ticket().querySelector('[role="alert"]')?.textContent;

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
/** Chooses the order type from the ticket's Order type list, as a person does. */
async function chooseType(name: 'Limit' | 'Market') {
  await act(async () => typesGroup().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => [...typesGroup().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
}
async function sizeIn(unit: 'base' | 'quote') {
  const select = host.querySelector<HTMLSelectElement>('[data-testid="perps-ticket-unit"]')!;
  await act(async () => {
    select.value = unit;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const best = (bid: string, ask: string) =>
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'BTC-PERP', bid, ask }, slippageCapBps: { known: true, value: '50' } },
  });

describe('the perp ticket’s size typed in the quote currency', () => {
  it('sends the base size the review names, beside what it comes to', async () => {
    render();
    await chooseType('Limit');
    await type('Price', '90000');
    await sizeIn('quote');
    await type('Size (USDC)', '1000');
    expect(host.querySelector('[data-testid="perps-ticket-value-size"]')!.getAttribute('data-size')).toBe('0.011');
    await press(ticket(), 'Review long');
    expect(preview.mock.calls[0]![1]).toMatchObject({ amount: '0.011', price: '90000' });
    expect(line('order-size').textContent).toBe('0.011 BTC');
    expect(line('order-value').dataset.value).toBe('990');
    run.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    await press(review()!, 'Open long');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', amount: line('order-size').dataset.size });
  });

  it('a price that moved before the review: the size is worked out again, never worth more than was typed', async () => {
    render();
    await press(ticket(), 'Short');
    await chooseType('Market');
    await sizeIn('quote');
    await type('Size (USDC)', '1000');
    expect(host.querySelector('[data-testid="perps-ticket-value-size"]')!.getAttribute('data-size')).toBe('0.011');
    best('100000', '100010');
    await press(ticket(), 'Review short');
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'sell', type: 'market', amount: '0.01' });
    expect(line('order-size').textContent).toBe('0.01 BTC');
    expect(line('order-value').dataset.value).toBe('1000');
  });

  it('under the venue’s smallest order: names it, and asks and sends nothing', async () => {
    render();
    await chooseType('Limit');
    await type('Price', '90000');
    await sizeIn('quote');
    await type('Size (USDC)', '50');
    await press(ticket(), 'Review long');
    expect(alertText()).toBe('Under the venue’s smallest order: 0.001 BTC, which is 90 USDC at this price. Nothing was sent.');
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('a size typed in one currency is never read in the other, and the ladder’s size is in the base asset', async () => {
    render();
    await type('Size (BTC)', '2');
    await sizeIn('quote');
    expect(field('Size (USDC)').value).toBe('');
    await type('Size (USDC)', '500');
    await act(async () => desk.toTicketOn(desk.market)('buy', { price: '90010', size: '0.002' }));
    expect(field('Size (BTC)').value).toBe('0.002');
    expect(preview.mock.calls[0]![1]).toMatchObject({ amount: '0.002', price: '90010' });
    expect(line('order-value').dataset.value).toBe('180.02');
  });
});

describe('the unit the account’s order defaults name', () => {
  const unit = () => host.querySelector<HTMLSelectElement>('[data-testid="perps-ticket-unit"]')!.value;

  it('starts the ticket in dollars, and the person can still switch it', async () => {
    render({ sizeUnit: 'quote' });
    expect(unit()).toBe('quote');
    await sizeIn('base');
    expect(unit()).toBe('base');
  });

  it('never changes a size already being typed when the settings arrive after it', async () => {
    render();
    await type('Size (BTC)', '0.002');
    render({ sizeUnit: 'quote' });
    expect(unit()).toBe('base');
    expect(field('Size (BTC)').value).toBe('0.002');
  });
});
