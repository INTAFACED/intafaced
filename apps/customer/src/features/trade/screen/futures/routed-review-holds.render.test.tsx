// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { chooseType, ticketField } from './ticket.test-util';
import { TestSessionProvider } from '../../../session';
import type { DailyLossView } from '../../risk/daily-loss-source';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, routePreview, run, createProtection, loss } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  routePreview: vi.fn(),
  run: vi.fn(),
  createProtection: vi.fn(),
  loss: { view: null as unknown },
}));

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);
const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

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
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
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
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        resource
        wallet={{}}
        risk={{
          dailyLoss: loss.view === null ? { status: 'empty' } : { status: 'ready', data: loss.view as DailyLossView, asOf: 0 },
        }}
        account={{ balances: emptyRead, positions: emptyRead, openOrders: emptyRead, fills: emptyRead }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          routePreview,
          createProtection,
          protectionAgent: async () => ({ ok: true, data: { approved: true } }),
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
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

async function limitLong(size = '0.01') {
  await chooseType('Limit');
  type(ticketField('Price'), '58000');
  type(ticketField('Size (BTC)'), size);
}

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
  // Catches: the outer route matching while the chosen venue priced another market. The single-venue tests have no nested quote.
  it('a different market in the selected route never opens confirmation', async () => {
    const wrong = route('hyperliquid', 'TEST Venue');
    wrong.chosen.preview.value = { ...wrong.chosen.preview.value, symbol: 'ETH-PERP' };
    routePreview.mockResolvedValueOnce({ ok: true, data: wrong });
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    expect(routedReview()).toBeNull();
    expect(ticket().textContent).toContain('different market');
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: confirmation after expiry before the timer fires in a suspended tab. Advancing timers normally hides that gap.
  it('a delayed timer cannot let a routed market order through after its price expires', async () => {
    vi.useFakeTimers({ now: new Date(ASOF), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      render();
      await chooseType('Market');
      type(ticketField('Size (BTC)'), '0.01');
      await press(button(ticket(), 'Review long'));
      const confirm = button(routedReview()!, 'Open long');
      expect(confirm.disabled).toBe(false);
      vi.setSystemTime(Date.parse(ASOF) + 15001);
      await press(confirm);
      expect(run).not.toHaveBeenCalled();
      expect(confirm.disabled).toBe(true);
      expect(routedReview()!.textContent).toContain('out of date');
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: the fresh route of an expired review going out before anyone saw its price, or never coming at all (#16690).
  it('a routed market order whose price ran out shows a fresh one, and only then sends it', async () => {
    vi.useFakeTimers({ now: new Date(ASOF), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const quoted = (ask: string) => async (symbol: string) => ({
      ok: true,
      data: { asOf: new Date().toISOString(), value: { symbol, bid: '89990', ask }, slippageCapBps: { known: true, value: '50' } },
    });
    routePreview.mockImplementation(async () => {
      const now = route('hyperliquid', 'TEST Venue');
      now.chosen.preview = { ...now.chosen.preview, asOf: new Date().toISOString() };
      return { ok: true, data: now };
    });
    run.mockResolvedValue(RESTING);
    const price = () => routedReview()!.querySelector('[data-line="worst-price"]')?.textContent;
    try {
      bestPrices.mockImplementation(quoted('90000'));
      render();
      await chooseType('Market');
      type(ticketField('Size (BTC)'), '0.01');
      await press(button(ticket(), 'Review long'));
      expect(price()).toBe('90,450 USDC');
      bestPrices.mockImplementation(quoted('90400'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_250);
      });
      expect(price()).toBe('90,852 USDC');
      expect(routedReview()!.textContent).toContain('The worst price was 90,450 USDC and is now 90,852 USDC.');
      expect(button(routedReview()!, 'Open long').disabled).toBe(true);
      await press(button(routedReview()!, 'Open long'));
      expect(run).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(700);
      });
      await press(button(routedReview()!, 'Open long'));
      expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'buy', price: '90852' });
    } finally {
      vi.useRealTimers();
    }
  });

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
    tiered.chosen.preview = {
      ...tiered.chosen.preview,
      value: { ...PREVIEW.value, perpetual: { ...PREVIEW.value.perpetual, riskTier } },
    } as never;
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
    expect(button(routedReview()!, 'Buy').disabled).toBe(false);
  });

  it('a reduce-only routed order is never held', async () => {
    loss.view = REACHED;
    render();
    await limitLong();
    await act(async () => ticket().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(button(ticket(), 'Review long'));
    expect(routedReview()!.querySelector('[data-testid="daily-loss-confirm"]')).toBeNull();
    expect(button(routedReview()!, 'Buy').disabled).toBe(false);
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
    expect(row(sheet, 'stop_loss')?.textContent).toBe(
      '56,000 USDC, sent on its own right after this order: until it is set, what fills has no stop loss',
    );
    expect(row(sheet, 'take_profit')?.textContent).toBe(
      '95,000 USDC, sent on its own right after this order: until it is set, what fills has no take profit',
    );
  });

  it('Confirm attaches each exit the review named to the routed order, once', async () => {
    run.mockResolvedValue(RESTING);
    render();
    await limitLong();
    type(ticketField('Stop loss (optional)'), '56000');
    type(ticketField('Take profit (optional)'), '95000');
    await press(button(ticket(), 'Review long'));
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
      '56,000 USDC: not sent, a stop loss or take profit is not set on TEST Other Venue from this ticket',
    );
    await press(button(sheet, 'Buy'));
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

describe('a routed perp review shows what the trade commits, from the venue’s figures (#15909)', () => {
  // Catches: a routed perp review that shows only the router's notional-plus-fees as the cost (300 USDC on a 60 USDC 5x trade) and drops the venue's margin and liquidation price; types allow both since the router cost and the venue preview are separate fields.
  it('names the initial margin, the liquidation price and the total to commit (margin and fees), and never calls the position value the cost', async () => {
    render();
    await limitLong();
    await press(button(ticket(), 'Review long'));
    const sheet = routedReview()!;
    expect(row(sheet, 'initial-margin')?.textContent).toBe('5.8');
    expect(row(sheet, 'liquidation')).not.toBeNull();
    expect(row(sheet, 'total')?.textContent).toBe('5.858 USDC');
    const value = row(sheet, 'route-total')!;
    expect(value.textContent).toBe('580.058 USDC');
    expect(value.previousElementSibling?.textContent).toBe('Position value with fees');
    expect(sheet.textContent).not.toContain('Expected total cost');
  });
});

describe('a risk-sized order stays on the venue its size and stop were worked out for (#15907)', () => {
  // Catches: a risk-sized order routed to a venue where its stop is not sent, opening a position sized for a stop that never rests (unbounded loss); nothing in types or the router knows a size depends on its stop.
  it('Review skips the venue route and opens the ticket venue’s own review, with the stop attached to the order', async () => {
    render({ ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' } });
    await limitLong();
    await press(button(ticket(), 'More order options'));
    await press(ticket().querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Size from my risk"]')!);
    const label = [...ticket().querySelectorAll('label')].find((l) => l.textContent?.includes('Loss at the stop (USDC)'))!;
    type(host.querySelector<HTMLInputElement>(`#${label.htmlFor}`)!, '50');
    type(ticketField('Stop loss (optional)'), '56000');
    await press(button(ticket(), 'Review long'));
    expect(ticket().querySelector('[role="alert"]')?.textContent ?? null).toBeNull();
    expect(routePreview).not.toHaveBeenCalled();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(routedReview()).toBeNull();
    const stop = document.querySelector<HTMLElement>('[data-line="stop_loss"]');
    expect(stop?.dataset.sent).toBe('yes');
    expect(stop?.textContent).toBe('56,000 USDC, sent on its own right after this order: until it is set, what fills has no stop loss');
  });
});
