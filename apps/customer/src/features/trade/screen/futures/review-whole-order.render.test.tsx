// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { setPractice } from '../../../../shared/practice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
  open: VenueOrder[] | 'unread';
  held: VenuePosition[];
} = { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], open: [], held: [] };
const preview = vi.fn();
const bestPrices = vi.fn();
const routePreview = vi.fn();
const run = vi.fn();
const createProtection = vi.fn();
const loss = { view: null as unknown };
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
const openRead = vi.fn();
const UNREAD = { ok: false, reason: 'error', code: 'test.unread', message: 'TEST unread' };
const readOf = <T,>(value: T[] | 'unread', reload = vi.fn()) =>
  value === 'unread' ? { data: null, failure: UNREAD, reload } : { data: { asOf: ASOF, value }, failure: null, reload };

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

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
  sessionStorage.clear();
  vi.setSystemTime(new Date(ASOF));
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  mockState.open = [];
  mockState.held = [];
  openRead.mockReset();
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
  vi.useRealTimers();
  setPractice(false);
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(status: VenueUp = STATUS) {
  root ??= createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        wallet={{}}
        resource
        risk={{
          dailyLoss: (loss.view === null ? { status: 'empty' } : { status: 'ready', data: loss.view }) as never,
          coolDown: { status: 'empty' },
          tradeLimit: { status: 'empty' },
        }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          routePreview,
          createProtection,
          openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.open } }),
          positions: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.held } }),
          protections: async () => ({ ok: true, data: { protections: [] } }),
          protectionAgent: async () => ({ ok: true, data: { approved: true } }),
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
        }}
        account={{
          balances: EMPTY_LIST,
          positions: readOf(mockState.held) as never,
          openOrders: readOf(mockState.open, openRead) as never,
          fills: EMPTY_LIST,
        }}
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
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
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

async function limitLong(size = '0.01') {
  await chooseType('Limit');
  type(ticketField('Price'), '58000');
  type(ticketField('Size (BTC)'), size);
}
const capped = () => (mockState.markets = [{ ...BTC, triggerSources: ['mark'], maxOrderQty: '0.005' }]);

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
    type(ticketField('Stop loss (optional)'), '56000');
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
    type(ticketField('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    expect(offer()).toBeNull();
    expect(ticket().textContent).toContain('a split order carries no stop loss or take profit');
  });

  it('with the exits cleared, the split is offered again', async () => {
    capped();
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    type(ticketField('Stop loss (optional)'), '');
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
    expect(button(splitReview()!, 'Buy').disabled).toBe(false);
  });
});

describe('the review names the whole order it sends (#12923 3)', () => {
  it("a limit's review says its side, its price, and the stop and target it attaches", async () => {
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    type(ticketField('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
    const sheet = review()!;
    expect(row(sheet, 'side')?.textContent).toBe('Long');
    expect(row(sheet, 'limit-price')?.textContent).toBe('58,000 USDC');
    expect(row(sheet, 'stop_loss')?.textContent).toBe(
      '56,000 USDC, sent on its own right after this order: until it is set, what fills has no stop loss',
    );
    expect(row(sheet, 'take_profit')?.textContent).toBe(
      '95,000 USDC, sent on its own right after this order: until it is set, what fills has no take profit',
    );
  });

  it("a short's review says short, and a market order's names no limit price", async () => {
    render();
    await chooseType('Market');
    await press(button(ticket(), 'Short'));
    type(ticketField('Size (BTC)'), '0.01');
    await press(button(ticket(), 'Review short'));
    const sheet = review()!;
    expect(row(sheet, 'side')?.textContent).toBe('Short');
    expect(row(sheet, 'limit-price')).toBeNull();
    expect(row(sheet, 'worst-price')).not.toBeNull();
  });

  // Catches: an order reviewed with a stop that its own liquidation comes before, as a typed trade or a press on the chart opens it: only the exchange's preview knows that price.
  it('a stop behind the liquidation the exchange names for this order is said in the review', async () => {
    const perpetual = { ...PREVIEW.value.perpetual, liquidationPrice: { known: true, value: '56500' } };
    preview.mockResolvedValue({ ok: true, data: { ...PREVIEW, value: { ...PREVIEW.value, perpetual } } });
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    expect(review()!.querySelector('[data-testid="late-stop"]')?.textContent).toContain('56,000 is at or below the estimated liquidation');
    await press(button(review()!, 'Back'));
    type(ticketField('Stop loss (optional)'), '57000');
    await press(button(ticket(), 'Review long'));
    expect(row(review()!, 'stop_loss')?.textContent).toContain('57,000 USDC');
    expect(review()!.querySelector('[data-testid="late-stop"]')).toBeNull();
  });

  it('a reduce-only review says its typed stop is not sent', async () => {
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    await act(async () => ticket().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(button(ticket(), 'Review long'));
    expect(row(review()!, 'stop_loss')?.textContent).toBe('56,000 USDC: not sent, a reduce-only order carries no stop loss or take profit');
  });

  it('Confirm attaches the stop the review named, not one typed on the ticket since', async () => {
    run.mockResolvedValue({
      kind: 'outcome',
      clientOrderId: '0x0e17',
      outcome: { definite: true, accepted: true, order: { status: 'open', filled: '0', venueClientOrderId: '0x0e17' } },
    });
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    type(ticketField('Stop loss (optional)'), '50000');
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

describe('the lines about the whole account and the home exchange never hold up an order (#16801)', () => {
  const shut: VenueMarket['session'] = {
    known: true,
    value: {
      state: 'closed',
      homeMarket: 'US stock market',
      offHoursMode: { known: false },
      offHoursBand: { known: false },
      offHoursMaxLeverageBps: null,
      reopensAt: '2026-11-25T14:30:00Z',
      offHoursRule: { known: false },
      schedule: { publishedBy: 'TEST', covers: 'stocks' },
    },
  };

  it('Confirm sends while the account is still being counted', async () => {
    setPractice(true);
    mockState.markets = [{ ...BTC, triggerSources: ['mark'], session: shut }];
    run.mockResolvedValue({ kind: 'outcome', outcome: { definite: true, accepted: true, legs: [] } });
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    const sheet = review()!;
    expect(row(sheet, 'home-shut')?.textContent).toMatch(/^Wall Street is shut, opens Wednesday/);
    expect(row(sheet, 'account-lasts')?.dataset.counted).toBe('no');
    await press(button(sheet, 'Open long'));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a split order’s review has both lines, and neither is there without a reason', async () => {
    setPractice(true);
    mockState.markets = [{ ...BTC, triggerSources: ['mark'], maxOrderQty: '0.005', session: shut }];
    render({ ...STATUS, ordersPerAction: 3 });
    await limitLong();
    await press(button(ticket(), 'Review long'));
    await press(button(offer()!, 'Place as 2 orders'));
    expect(row(splitReview()!, 'home-shut')).not.toBeNull();
    expect(row(splitReview()!, 'account-lasts')).not.toBeNull();
    act(() => setPractice(false));
    expect(row(splitReview()!, 'account-lasts')).toBeNull();
  });
});

describe('the orders that already wait to open the same way (#16825)', () => {
  const CANCELS = { ...STATUS, cancelsPerAction: 20 };
  const waits = (id: string, over: Partial<VenueOrder> = {}): VenueOrder => ({
    venueOrderId: id,
    venueClientOrderId: id,
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    timeInForce: 'GTC',
    price: '57000',
    amount: '9',
    filled: '6',
    remaining: '3',
    averagePrice: null,
    status: 'partially_filled',
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: false,
    trigger: null,
    ...over,
  });
  const stop = { price: '59000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null } as const;
  const OTHERS = [
    waits('0x0a', { side: 'sell' }),
    waits('0x0b', { reduceOnly: true }),
    waits('0x0c', { reduceOnly: true, trigger: stop }),
    waits('0x0d', { trigger: stop, waitsForEntry: true, parentClientOrderId: '0x01' }),
    waits('0x0e', { symbol: 'ETH-PERP' }),
    waits('0x0f', { status: 'canceled' }),
  ];
  const LONG: VenuePosition = {
    symbol: 'BTC-PERP',
    side: 'long',
    size: '6.87',
    entryPrice: '58000',
    markPrice: '58000',
    unrealisedPnl: '0',
    marginMode: 'isolated',
    margin: '39846',
    leverageBps: 100_000,
    liquidationPrice: { known: false },
  };
  const line = () => review()!.querySelector<HTMLElement>('[data-line="waiting-orders"]');
  const asked = () => document.querySelector<HTMLElement>('[data-testid="venue-cancel-ask"]');

  // Catches: "Cancel those" taking a stop, a close or another market's order with it, or a total that counts what closes a position.
  it('are named and added up, and "Cancel those" cancels exactly them, once confirmed', async () => {
    mockState.open = [waits('0x01'), waits('0x02', { remaining: '2.13', price: '56000' }), ...OTHERS];
    mockState.held = [LONG];
    run.mockResolvedValue({
      kind: 'outcome',
      outcome: { definite: true, accepted: true, order: null, legs: [{ accepted: true }, { accepted: true }] },
    });
    render(CANCELS);
    await limitLong('0.01');
    await press(button(ticket(), 'Review long'));
    expect(line()?.textContent).toBe('5.13 BTC, 12.01 in total Cancel those');

    button(review()!, 'Cancel those').focus();
    await press(button(review()!, 'Cancel those'));
    await vi.waitFor(() => expect(asked()?.querySelectorAll('[data-testid="venue-cancel-asked"] li')).toHaveLength(2));
    expect(run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(button(asked()!, 'Cancel 2 orders').disabled).toBe(false), 3000);
    await press(button(asked()!, 'Cancel 2 orders'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toEqual({
      kind: 'cancel_orders',
      orders: ['0x01', '0x02'].map((venueClientOrderId) => ({ symbol: 'BTC-PERP', venueClientOrderId })),
    });

    expect(openRead).toHaveBeenCalled();
    mockState.open = OTHERS;
    render(CANCELS);
    expect(line()).toBeNull();
    await press(button(asked()!, 'Close'));
    expect(asked()).toBeNull();
    expect(review()!.closest('dialog')!.contains(document.activeElement)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: open orders nobody could read passed over as if nothing waited.
  it('are said to be unread when they are, and an order that only closes has no such line', async () => {
    mockState.open = 'unread';
    render(CANCELS);
    await limitLong();
    await press(button(ticket(), 'Review long'));
    expect(line()?.textContent).toBe('Your open orders can’t be read now');
    await press(button(review()!, 'Back'));
    mockState.held = [{ ...LONG, side: 'short' }];
    render(CANCELS);
    await press(button(ticket(), 'Review long'));
    expect(review()).not.toBeNull();
    expect(line()).toBeNull();
  });

  // Catches: an order that was just placed counted as one that already waited, beside its own answer.
  it('never count the order itself once it is sent', async () => {
    run.mockResolvedValue({ kind: 'unknown', clientOrderId: '0x0e17', nonce: null });
    render(CANCELS);
    await limitLong();
    await press(button(ticket(), 'Review long'));
    await press(button(review()!, 'Open long'));
    mockState.open = [waits('0x0e17')];
    render(CANCELS);
    expect(review()).not.toBeNull();
    expect(line()).toBeNull();
  });
});
