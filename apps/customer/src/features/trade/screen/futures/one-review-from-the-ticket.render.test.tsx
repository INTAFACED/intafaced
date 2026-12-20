// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmReview, reviewReady } from '../../../../actions/review/review.testkit';
import type { VenueFill, VenueMarket, VenuePreview, VenueUp } from '../../venue-api';
import type { Ref } from '@intafaced/contracts/actions/ref';
import type { ReviewedOrder } from '@intafaced/contracts/trade-venue-review-procedures';
import { deviceStore, saveChecklist } from './pre-trade-checklist';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-03T00:00:00Z';
const OWNER = '0xabcdef0123456789abcdef0123456789abcdef01';
const review = vi.fn();
const bestPrices = vi.fn();
const run = vi.fn();
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: { address: '0x116d8f7751e72306d499dd61ae826e46a726c632', feeBps: '0.5' },
  test: true,
  routes: false,
};

const XEXB: VenueMarket = {
  symbol: 'XEXB-PERP',
  kind: 'perpetual',
  baseAsset: 'XEXB',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.1',
  lotSize: '0.1',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '100' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;
let parts: DeskParts | null = null;
let fills: VenueFill[] | null = [];

beforeEach(() => {
  fills = [];
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(ASOF) });
  host = document.createElement('div');
  document.body.append(host);
  review.mockReset().mockImplementation(async ({ target, order }) => quoted(target, order));
  run.mockReset();
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '99.9', ask: '100.1' }, slippageCapBps: { known: true, value: '50' } },
  });
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  localStorage.clear();
  vi.useRealTimers();
});

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner={OWNER}
        wallet={{}}
        risk
        resource
        actions={{ run, resend: vi.fn() }}
        api={{ review, bestPrices, markets: async () => ({ ok: true, data: { asOf: ASOF, value: [XEXB] } }) }}
        account={{
          balances: EMPTY_LIST,
          positions: EMPTY_LIST,
          openOrders: EMPTY_LIST,
          fills: { ...EMPTY_LIST, data: fills && { asOf: ASOF, value: fills } },
          approval: { data: { asOf: ASOF, value: '0.5' }, failure: null, reload: vi.fn() },
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: [XEXB] }, failure: null, reload: vi.fn() };
          if (key === 'venue-gated-list') {
            return {
              data: { asOf: ASOF, value: [{ symbol: 'XEXB-PERP', open: true, code: null, message: null, blockers: [] }] },
              failure: null,
              reload: vi.fn(),
            };
          }
          if (key.startsWith('best:')) {
            return {
              data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', bid: '99.9', ask: '100.1' }, slippageCapBps: { known: true, value: '50' } },
              failure: null,
              reload: vi.fn(),
            };
          }
          if (key.startsWith('lev:')) {
            return {
              data: { asOf: ASOF, value: { symbol: 'XEXB-PERP', leverageBps: 100_000, marginMode: 'isolated' as const } },
              failure: null,
              reload: vi.fn(),
            };
          }
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk
            mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
            symbol="XEXB-PERP"
            frame={(p) => {
              parts = p;
              return p.ticket;
            }}
          />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const PREVIEW: VenuePreview = {
  symbol: 'XEXB-PERP',
  kind: 'perpetual',
  lock: { asset: 'USDC', amount: '1.9' },
  role: 'maker',
  venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
  builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
  perpetual: {
    leverageBps: 100_000,
    marginMode: 'isolated',
    initialMargin: { known: true, value: '1.9' },
    liquidationPrice: { known: true, value: '87.4' },
    riskTier: { current: 1, projected: 2, maxLeverageBps: 50_000, maintenanceRate: '0.02', confirmRequired: true },
  },
};

const quoted = (target: Ref, order: ReviewedOrder) => ({
  ok: true as const,
  data: reviewReady({ target, order, preview: { venueId: 'test-venue', asOf: ASOF, value: PREVIEW } }),
});
const filled = (fillId: string, venueClientOrderId: string, price: string): VenueFill => ({
  fillId,
  venueClientOrderId,
  symbol: 'XEXB-PERP',
  side: 'buy',
  price,
  amount: '0.1',
  role: 'taker',
  venueFee: '0.00425',
  builderFee: '0.0005',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: ASOF,
});
const fillsAtOnce = async (order: ReviewedOrder) => ({
  kind: 'outcome',
  outcome: {
    definite: true,
    accepted: true,
    venueRef: 'TEST-1',
    order: { ...order, filled: '0.2', remaining: '0', averagePrice: null, status: 'filled', venueClientOrderId: null },
    asOf: ASOF,
  },
  reused: false,
  clientOrderId: '0xTEST1',
  nonce: '1',
});
const sheet = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');
const box = (testId: string, at = 0) =>
  sheet()!.querySelectorAll<HTMLInputElement>(`[data-testid="${testId}"] input[type="checkbox"]`)[at]!;
const confirm = () => [...sheet()!.querySelectorAll('button')].find((b) => b.textContent === 'Open long')!;
const fill = (size: string) => act(async () => parts!.toTicketOn(parts!.market)('buy', { size, price: '95' }));

describe('a single order goes from the ticket through the one review', () => {
  // Catches: the ticket dropping a step it still owes, or a send that doesn't tell the server what the person confirmed.
  it('waits for the higher risk tier and the checklist, then sends the reviewed order with its guard and that tier', async () => {
    saveChecklist(deviceStore(), OWNER, { on: true, items: ['Stop is set'] });
    run.mockResolvedValue({ kind: 'rejected', detail: 'TEST' });
    render();
    await fill('0.2');
    await confirmReview(confirm());
    expect(confirm().disabled).toBe(true);
    act(() => box('venue-tier-confirm').click());
    await confirmReview(confirm());
    expect(sheet()!.querySelector('[data-testid="checklist-wait"]')?.textContent).toContain('Stop is set');
    expect(run).not.toHaveBeenCalled();

    act(() => box('pre-trade-checklist').click());
    await confirmReview(confirm());
    const { target, order } = review.mock.calls[0]![0];
    expect(run.mock.calls).toEqual([[order, { guard: quoted(target, order).data.guard, acceptedRiskTier: 2 }]]);
  });

  // Catches: the window showing the ticket's own copy of an order, while the server's copy is the one that is sent.
  it('shows the order as the server will send it', async () => {
    review.mockImplementation(async ({ target, order }) => quoted(target, { ...order, amount: '0.1' }));
    render();
    await fill('0.2');
    expect(sheet()!.querySelector<HTMLElement>('[data-line="order-size"]')?.dataset.size).toBe('0.1');
  });

  // Catches: a filled order that still reads as a plan, with its estimates and no word of what it really paid.
  it('says what filled and at what price, apart from the figures it was confirmed on', async () => {
    run.mockImplementation(fillsAtOnce);
    fills = [filled('1', '0xtest1', '94.9'), filled('2', '0xtest1', '95'), filled('3', '0xother', '40')];
    render();
    await fill('0.2');
    expect(sheet()!.querySelector('[data-testid="venue-fill"], [data-testid="review-as-confirmed"]')).toBeNull();
    act(() => box('venue-tier-confirm').click());
    await confirmReview(confirm());
    expect(sheet()!.querySelector('[data-testid="venue-fill"]')?.textContent).toBe(
      '0.2 XEXB at an average price of 95.0 USDC. Fees paid: 0.0095 USDC.',
    );
    expect(sheet()!.querySelector('[data-testid="review-as-confirmed"]')).not.toBeNull();
  });

  // Catches: fills that haven't come yet passed over in silence, as if the order had paid nothing.
  it('says that the price and fees of a filled order are still to be read', async () => {
    run.mockImplementation(fillsAtOnce);
    fills = null;
    render();
    await fill('0.2');
    act(() => box('venue-tier-confirm').click());
    await confirmReview(confirm());
    expect(sheet()!.querySelector('[data-testid="venue-fill"]')).toBeNull();
    expect(sheet()!.querySelector('[data-testid="venue-fill-unread"]')).not.toBeNull();
  });

  // Catches: a window for the order the person has just changed, opened by an answer that came back late.
  it('opens no window for a ticket that changed before the first answer', async () => {
    let answer: (value: unknown) => void = () => undefined;
    review.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    render();
    await fill('0.2');
    const { target, order } = review.mock.calls[0]![0];
    act(() => {
      const size = host.querySelector<HTMLInputElement>('[data-testid="perps-ticket-size"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '0.3');
      size.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => answer(quoted(target, order)));
    expect(sheet()).toBeNull();
  });
});
