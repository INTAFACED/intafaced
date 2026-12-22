// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { heldKeys } from '../../venue/VenueKit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
} = { markets: [], best: { bid: '1499.9', ask: '1500' }, unpolled: [] };
const preview = vi.fn();
const bestPrices = vi.fn();
const routePreview = vi.fn();
const run = vi.fn();
const createProtection = vi.fn();
const loss = { view: null as unknown };
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

const bestOf = (_symbol: string) => mockState.best;

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

const ETH: VenueMarket = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.1',
  lotSize: '0.0001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '1500' },
  funding: { known: false },
};

const PREVIEW = {
  asOf: ASOF,
  value: {
    symbol: 'ETH-PERP',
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
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [{ ...ETH, triggerSources: ['mark'] }];
  mockState.best = { bid: '1499.9', ask: '1500' };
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
          protectionAgent: async () => ({ ok: true, data: { approved: true } }),
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
        }}
        account={{ balances: EMPTY_LIST, positions: EMPTY_LIST, openOrders: EMPTY_LIST, fills: EMPTY_LIST }}
        read={(_fn: unknown, key: string) => {
          if (key.startsWith('lev:'))
            return { data: { asOf: ASOF, value: { leverageBps: 100000, marginMode: 'cross' } }, failure: null, reload: vi.fn() };
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
          if (key === 'venue-gated-list')
            return {
              data: { asOf: ASOF, value: [{ symbol: 'ETH-PERP', open: true, code: null, message: null, blockers: [] }] },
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
          <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="ETH-PERP" frame={flatFrame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const splitReview = () => document.querySelector<HTMLElement>('[data-testid="venue-split-review"]');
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

async function ladderLong(count = '3') {
  const types = ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
  await act(async () => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  expect([...types.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toContain('Ladder');
  await act(async () => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await chooseType('Ladder');
  type(ticketField('Start price (USDC)'), '1450');
  type(ticketField('End price (USDC)'), '1350');
  type(ticketField('Number of orders'), count);
  type(ticketField('Total size (ETH)'), '0.5');
}
const rungs = () => [...host.querySelectorAll<HTMLElement>('[data-testid="venue-ladder-rungs"] dd')].map((d) => d.textContent);
const accepted = (legs: number) => ({
  kind: 'outcome',
  clientOrderId: null,
  nonce: '1',
  reused: false,
  outcome: {
    definite: true,
    accepted: true,
    venueRef: null,
    order: null,
    asOf: ASOF,
    legs: Array.from({ length: legs }, (_, i) => ({
      definite: true,
      accepted: true,
      venueRef: null,
      order: { venueClientOrderId: `0xc${i}`, status: 'open', filled: '0' },
      asOf: ASOF,
    })),
  },
});

describe('a ladder order on the futures ticket (#16157)', () => {
  // Catches: the ticket showing one order's cost for a ladder, as the beta walk found; the totals add per rung in the ticket and no other test reaches them.
  it('before Review, it shows each order’s price and size, and the whole ladder’s value, margin and fees', async () => {
    render();
    await ladderLong();
    expect(rungs()).toEqual([
      '0.1667 ETH at 1,450 USDC',
      '0.1667 ETH at 1,400 USDC',
      '0.1666 ETH at 1,350 USDC',
      '700.005 USDC',
      '70.0005 USDC',
      '0.0700005 USDC',
    ]);
    expect(host.querySelector('[data-testid="perps-ticket-cost"]')?.getAttribute('data-value')).toBe('70.0705005');
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a ladder sent as anything but its reviewed rungs in one signed action, or rungs left without their own key so Open orders can't cancel one alone; a mock-free path doesn't exist for the wallet, and the split tests send one price.
  it('Confirm places all three in one signed action, lists each order placed, and keeps each order’s own key so Open orders cancels one alone', async () => {
    run.mockResolvedValue(accepted(3));
    render({ ...STATUS, ordersPerAction: 10 });
    await ladderLong();
    await press(button(ticket(), 'Review ladder long'));
    expect(row(splitReview()!, 'split')?.textContent).toBe(
      '3 limit orders: 0.1667 ETH at 1,450 USDC; 0.1667 ETH at 1,400 USDC; 0.1666 ETH at 1,350 USDC',
    );
    await press(button(splitReview()!, 'Open long'));
    expect(preview).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenCalledTimes(1);
    const [sent] = run.mock.calls[0]!;
    expect(sent.kind).toBe('place_orders');
    expect(sent.orders.map((o: { price: string; amount: string }) => [o.price, o.amount])).toEqual([
      ['1450', '0.1667'],
      ['1400', '0.1667'],
      ['1350', '0.1666'],
    ]);
    expect(new Set(sent.orders.map((o: { clientOrderKey: string }) => o.clientOrderKey)).size).toBe(3);
    const keyed = heldKeys('0x1111111111111111111111111111111111111111');
    expect(['0xc0', '0xc1', '0xc2'].map((id) => keyed.get(id))).toEqual(
      sent.orders.map((o: { clientOrderKey: string }) => o.clientOrderKey),
    );
    const placed = host.querySelector<HTMLElement>('[data-testid="venue-split-placed"]')!;
    expect(placed.querySelectorAll('li')).toHaveLength(3);
    expect(placed.querySelector('li')?.textContent).toContain('0.1667 ETH at 1450 USDC');
  });

  // Catches: a ladder too big for one signature sent anyway, so the venue takes part of it after the trader signed; ordersPerAction is only read here and in the split offer.
  it('a venue that takes a ladder larger than one signed action refuses before review, unless a session key signs', async () => {
    render({ ...STATUS, ordersPerAction: 2, tradesSignedBy: 'owner_wallet' });
    await ladderLong();
    await press(button(ticket(), 'Review ladder long'));
    expect(ticket().querySelector('[data-code="trade.venue.not_offered"]')?.textContent).toContain(
      'TEST Venue takes at most 2 orders in one signed action',
    );
    expect(preview).not.toHaveBeenCalled();
  });

  // Catches: a ladder sent order by order that keeps sending after a refusal, or that calls unsent orders placed; this is the only path that sends one reviewed action in parts.
  it('with a session key taking one order per action, each order goes on its own and stops at the first refused', async () => {
    run
      .mockResolvedValueOnce({
        ...accepted(0),
        outcome: { ...accepted(0).outcome, legs: undefined, order: { venueClientOrderId: '0xa', status: 'open', filled: '0' } },
      })
      .mockResolvedValueOnce({ kind: 'refused', code: 'trade.venue.refused', message: 'Insufficient margin', beforeWallet: false });
    render({ ...STATUS, ordersPerAction: 1, tradesSignedBy: 'session_key' });
    await ladderLong();
    await press(button(ticket(), 'Review ladder long'));
    await press(button(splitReview()!, 'Open long'));
    expect(run.mock.calls.map(([i]) => [i.kind, i.price])).toEqual([
      ['place_order', '1450'],
      ['place_order', '1400'],
    ]);
    const lines = [...host.querySelectorAll<HTMLElement>('[data-testid="venue-split-placed"] li')].map((li) => li.textContent);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/1450 USDC — Open$/);
    expect(lines[1]).toContain('1400 USDC — ');
    expect(lines[1]).not.toMatch(/Open$|Not sent$/);
    expect(lines[2]).toMatch(/1350 USDC — Not sent$/);
  });
});
