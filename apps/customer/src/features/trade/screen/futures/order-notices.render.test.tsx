// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import type { AsOf, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import { ToastProvider } from '@intafaced/ui/lit';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
  openOrders: AsOf<VenueOrder[]>;
} = { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], openOrders: { venueId: 'hyperliquid', asOf: ASOF, value: [] } };
const preview = vi.fn();
const bestPrices = vi.fn();
const routePreview = vi.fn();
const run = vi.fn();

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);
const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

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
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  mockState.openOrders = { venueId: 'hyperliquid', asOf: ASOF, value: [] };
  preview.mockReset();
  run.mockReset();
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
});

afterEach(() => {
  vi.useRealTimers();
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(node));
}

const desk = () => (
  <TestVenueProvider
    owner="0x1111111111111111111111111111111111111111"
    risk
    resource
    wallet={{}}
    account={{ balances: emptyRead, positions: emptyRead, openOrders: { ...emptyRead, data: mockState.openOrders }, fills: emptyRead }}
    actions={{ run, resend: vi.fn() }}
    api={{
      preview,
      bestPrices,
      routePreview,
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
      <ToastProvider stack closeLabel="Dismiss">
        <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
      </ToastProvider>
    </TestSessionProvider>
  </TestVenueProvider>
);
const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
const region = () => document.querySelector<HTMLElement>('[data-slot="toast-region"]')!;
const notices = () => [...region().querySelectorAll<HTMLElement>('[data-slot="toast"]')];
const titles = () => notices().map((n) => n.querySelector('[data-part="title"]')?.textContent);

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

async function sendLong() {
  render(desk());
  await chooseType('Limit');
  type(ticketField('Price'), '58000');
  type(ticketField('Size (BTC)'), '0.01');
  preview.mockResolvedValueOnce({ ok: true, data: PREVIEW });
  await press(button(ticket(), 'Review long'));
  let answer!: (value: unknown) => void;
  run.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const confirm = button(review(), 'Open long');
  await press(confirm);
  return {
    confirm,
    answer: (value: unknown) =>
      act(async () => {
        answer(value);
      }),
  };
}

const REFUSED_ON_VENUE = {
  kind: 'outcome',
  outcome: {
    definite: true,
    accepted: false,
    refusal: { venueId: 'hyperliquid', code: 'price_band', detail: 'Price too far from mark' },
    asOf: ASOF,
  },
  reused: false,
  clientOrderId: 'c1',
  nonce: '1',
};

describe('an order’s answer is a notice on the desk, and the ticket still shows it (#13037)', () => {
  it('a refused order’s notice reads as refused, in the ticket’s own words', async () => {
    const sent = await sendLong();
    expect(notices(), 'nothing before the venue answers').toHaveLength(0);
    await sent.answer(REFUSED_ON_VENUE);
    expect(titles()).toEqual(['The venue refused it: Price too far from mark']);
    const inTicket = [...document.querySelectorAll('[data-testid="venue-outcome"]')].map((o) => o.textContent);
    expect(inTicket, 'the ticket still shows the result').toContain('The venue refused it: Price too far from mark');
  });

  it('a refusal before the venue (our own door) is said as the ticket says it', async () => {
    const sent = await sendLong();
    await sent.answer({ kind: 'refused', code: 'trade.venue.closed', message: 'The market is closed.', beforeWallet: true });
    expect(titles()).toEqual(['The venue refused it: The market is closed.']);
  });

  // Catches: a resting order's answer said by a notice over the review that already says it, and a ticket that still says the order is open after it was cancelled or filled; both are words on screen, which no type or schema sees.
  it('a resting order’s answer is said once, and the ticket stops saying it is open once it has left the book', async () => {
    const order: VenueOrder = {
      venueOrderId: 'TEST-1',
      venueClientOrderId: '0xabc',
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'limit',
      timeInForce: 'GTC',
      price: '58000',
      amount: '0.01',
      filled: '0',
      remaining: '0.01',
      averagePrice: null,
      status: 'open',
      locked: '58',
      lockedAsset: 'USDC',
      reduceOnly: false,
    };
    const said = () => document.body.textContent!.split('Open on the venue.').length - 1;
    const read = (asOf: string, value: VenueOrder[]) => {
      mockState.openOrders = { venueId: 'hyperliquid', asOf, value };
      act(() => root!.render(desk()));
    };
    const sent = await sendLong();
    await sent.answer({
      kind: 'outcome',
      outcome: { definite: true, accepted: true, venueRef: 'TEST-1', order, asOf: '2026-11-25T00:00:05Z' },
      reused: false,
      clientOrderId: '0xabc',
      nonce: '1',
    });
    expect(notices(), 'the review on screen says it').toHaveLength(0);
    expect(said()).toBe(1);
    await press(button(review(), 'Back'));
    expect(said(), 'a read from before the order was placed proves nothing').toBe(1);
    read('2026-11-25T00:00:10Z', [order]);
    expect(said()).toBe(1);
    read('2026-11-25T00:00:20Z', []);
    expect(said()).toBe(0);
  });

  it('Confirm carries the ring for a buy from the press until the ring has run, then lets it go', async () => {
    const sent = await sendLong();
    expect(sent.confirm.getAttribute('data-lit-ring')).toBe('buy');
    await act(async () => {
      const end = new Event('animationend', { bubbles: true });
      Object.defineProperty(end, 'animationName', { value: 'lit-ring-clear' });
      sent.confirm.dispatchEvent(end);
    });
    expect(sent.confirm.hasAttribute('data-lit-ring')).toBe(false);
    await sent.answer(REFUSED_ON_VENUE);
  });
});
