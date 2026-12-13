// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, chosenType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import type { ChartLayers } from './VenueFuturesDesk';
import { parseAmount } from '../../../../shared/money';
import { BookColumn } from '../perps/PerpsChart';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, run, holdInView } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
  holdInView: vi.fn(() => () => {}),
}));

vi.mock('../../../../shared/hold-in-view', () => ({ holdInView }));

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

vi.mock('../../risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
  useCoolDown: () => ({ status: 'empty' }),
  useTradeLimit: () => ({ status: 'empty' }),
}));

vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  const empty = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => '0x1111111111111111111111111111111111111111',
    useVenueAccount: () => ({ balances: empty, positions: empty, openOrders: empty, fills: empty, reload: vi.fn() }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({ preview, bestPrices, markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }) }),
  };
});
vi.mock('../../account/AccountMode', async (original) => ({
  ...(await original<typeof import('../../account/AccountMode')>()),
  ActionLimitWarning: () => null,
}));
vi.mock('../../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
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

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  preview.mockReset();
  run.mockReset();
  holdInView.mockClear();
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

let parts: DeskParts | null = null;
async function press(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
  });
}
function render() {
  root = createRoot(host);
  const mounted = root;
  const frame = (p: DeskParts) => {
    parts = p;
    return p.ticket;
  };
  act(() =>
    mounted.render(
      <TestVenueProvider
        read={(_fn: unknown, key: string) => {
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
          if (key === 'venue-book:BTC-PERP')
            return {
              data: {
                asOf: ASOF,
                value: {
                  asks: [
                    { price: '62500', amount: '1' },
                    { price: '62600', amount: '1' },
                  ],
                  bids: [
                    { price: '62499', amount: '1' },
                    { price: '58000', amount: '1' },
                  ],
                },
              },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const toTicket = async (...args: Parameters<ChartLayers['toTicket']>) => {
  await act(async () => {
    parts!.toTicketOn(parts!.market)(...args);
  });
};
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');

describe('a price picked on the perp desk’s book ladder', () => {
  it('fills a limit buy at a picked ask, at the ladder’s size, and opens the review; nothing is sent', async () => {
    render();
    await toTicket('buy', { price: '90010', size: '0.002' });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'BTC-PERP', side: 'buy', type: 'limit', price: '90010', amount: '0.002' });
    expect(review()).not.toBeNull();
    expect(ticketField('Price').value).toBe('90010');
    expect(ticketField('Size (BTC)').value).toBe('0.002');
    expect(chosenType()).toBe('limit');
    expect(run).not.toHaveBeenCalled();
  });

  it('fills a limit sell at a picked bid, from a market ticket on the long side, and opens the review; nothing is sent', async () => {
    render();
    await chooseType('Market');
    await toTicket('sell', { price: '89980', size: '0.005' });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'sell', type: 'limit', price: '89980', amount: '0.005' });
    expect(review()).not.toBeNull();
    expect(ticketField('Price').value).toBe('89980');
    expect(run).not.toHaveBeenCalled();
  });

  it('Long and Short with the ladder’s size fill the side and size only: no review, nothing sent', async () => {
    render();
    await toTicket('sell', { size: '0.003' });
    expect(ticketField('Size (BTC)').value).toBe('0.003');
    expect(button(ticket(), 'Review short')).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
  it('Short from a limit ticket with a typed price turns the ticket to a market short at its worst price, not the old limit price', async () => {
    render();
    await chooseType('Limit');
    type(ticketField('Price'), '61000');
    await toTicket('sell', { size: '0.003' });
    expect(chosenType()).toBe('market');
    expect(ticketField('Price')).toBeNull();
    expect(ticketField('Worst price (slippage limit)').value).toBe('89541');
    expect(ticketField('Size (BTC)').value).toBe('0.003');
    expect(button(ticket(), 'Review short')).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('Long on a contract whose venue takes no market order keeps the limit ticket at the best ask, not the old limit price; nothing is sent', async () => {
    mockState.markets = [{ ...BTC, orderTypes: ['limit'] }];
    render();
    type(ticketField('Price'), '61000');
    await toTicket('buy', { size: '0.002' });
    expect(chosenType()).toBe('limit');
    expect(ticketField('Price').value).toBe('90000');
    expect(ticketField('Size (BTC)').value).toBe('0.002');
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('on a contract whose venue takes no limit order, says the picked price was not used: side and size fill, no review, nothing sent', async () => {
    mockState.markets = [{ ...BTC, orderTypes: ['market'] }];
    render();
    await toTicket('buy', { price: '90010', size: '0.002' });
    const said = ticket().querySelector<HTMLElement>('[role="alert"][data-code="trade.venue.not_offered"]');
    expect(said?.textContent).toBe(
      'TEST Venue takes no limit order on BTC-PERP, so the price 90010 picked on the book was not used. Nothing was sent.',
    );
    expect(ticketField('Size (BTC)').value).toBe('0.002');
    expect(button(ticket(), 'Review long')).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('the book’s starting size', () => {
  const FINE: VenueMarket = { ...BTC, lotSize: '0.00001', minOrderNotional: '10', mark: { known: true, value: '62500' } };
  const layers = (p: DeskParts): ChartLayers => ({
    orders: undefined,
    lines: [],
    orderLines: [],
    owner: null,
    position: null,
    positionUnread: false,
    openOrders: 0,
    toTicket: p.toTicketOn(p.market),
    limitTif: 'GTC',
  });
  const draw = () => {
    mockState.markets = [FINE];
    mockState.best = { bid: '62499', ask: '62500' };
    root = createRoot(host);
    const mounted = root;
    const frame = (p: DeskParts) => (
      <>
        <BookColumn id="book" market={p.market} venueName="TEST Venue" layers={layers(p)} />
        {p.ticket}
      </>
    );
    act(() =>
      mounted.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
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
            if (key === 'venue-book:BTC-PERP')
              return {
                data: {
                  asOf: ASOF,
                  value: {
                    asks: [
                      { price: '62500', amount: '1' },
                      { price: '62600', amount: '1' },
                    ],
                    bids: [
                      { price: '62499', amount: '1' },
                      { price: '58000', amount: '1' },
                    ],
                  },
                },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
  };
  const bookSize = () => host.querySelector<HTMLInputElement>('[data-testid="perps-book-size"] input')!;
  const price = (text: string) =>
    [...host.querySelectorAll('[data-testid="perps-book-price"]')].find((p) => p.textContent === text)!.querySelector('button')!;
  const bookKey = (name: string) => host.querySelector<HTMLButtonElement>(`[data-testid="venue-book-tape"] [aria-label="${name}"]`)!;

  it.each([
    ['62,500', 'buy', '62500', '0.00017'],
    ['62,499', 'sell', '62499', '0.00017'],
    ['58,000', 'sell', '58000', '0.00018'],
  ])(
    'a press on %s with the untouched size is accepted: the size shown, raised only where that bid needs more',
    async (text, side, at, amount) => {
      draw();
      expect(bookSize().value).toBe('0.00017');
      await press(price(text));
      expect(preview.mock.calls[0]![1]).toMatchObject({ side, type: 'limit', price: at, amount });
      run.mockImplementation(async (order: { price: string; amount: string }) => ({
        kind: 'outcome',
        outcome: {
          definite: true,
          accepted: parseAmount(order.price) * parseAmount(order.amount) >= parseAmount('10') * parseAmount('1'),
          legs: [],
        },
      }));
      await press(button(review()!, side === 'buy' ? 'Open long' : 'Open short'));
      expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side, price: at, amount });
      expect(await run.mock.results[0]!.value).toMatchObject({ outcome: { accepted: true } });
    },
  );

  it('lowered one lot below it, the press is refused in words and nothing is asked or sent', async () => {
    draw();
    await press(bookKey('Less BTC'));
    expect(bookSize().value).toBe('0.00016');
    await press(price('62,499'));
    expect(ticket().querySelector('[data-code="trade.below_min_notional"]')?.textContent).toBe(
      'Under the venue’s smallest order: 0.00017 BTC, which is 10.62483 USDC at this price. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('Long and Short on a second chart’s book, on another market', () => {
  const ETH: VenueMarket = { ...BTC, symbol: 'ETH-PERP', baseAsset: 'ETH', mark: { known: true, value: '3000' } };
  const layersOn = (market: VenueMarket) => ({ toTicket: parts!.toTicketOn(market) });

  it('Short on ETH-PERP’s book turns the ticket to ETH-PERP, short, at the ladder’s size; nothing is reviewed or sent', async () => {
    mockState.markets = [BTC, ETH];
    render();
    expect(ticketField('Size (BTC)')).toBeTruthy();
    await act(async () => {
      layersOn(ETH).toTicket('sell', { size: '0.04' });
    });
    expect(ticketField('Size (BTC)')).toBeNull();
    expect(ticketField('Size (ETH)').value).toBe('0.04');
    expect(button(ticket(), 'Review short')).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('a price picked on ETH-PERP’s ladder reviews a limit order on ETH-PERP, not on the desk’s BTC-PERP', async () => {
    mockState.markets = [BTC, ETH];
    render();
    await act(async () => {
      layersOn(ETH).toTicket('buy', { price: '3001', size: '0.05' });
    });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'ETH-PERP', side: 'buy', type: 'limit', price: '3001', amount: '0.05' });
    expect(ticketField('Size (ETH)').value).toBe('0.05');
    expect(run).not.toHaveBeenCalled();
  });
});
