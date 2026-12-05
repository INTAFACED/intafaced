// @vitest-environment happy-dom
// On the desk an order's answer is also a notice, in the desk's stack (issue 13037): it says only what the venue answered,
// in the ticket's own words, and the ticket still shows the result. A refused order's notice reads as refused. Confirm,
// pressed, carries the ring for the order's side until the ring has run. The stack itself: at most 3, each one behind
// placed one further back, held while the pointer is on it, each gone after its 5s.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { ToastProvider, useToast } from '@intafaced/ui/lit';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, routePreview, run } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    /** Contracts whose best-price poll has not answered yet: only the fresh read at review knows their price. */
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  routePreview: vi.fn(),
  run: vi.fn(),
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
    useVenueAccount: () => ({ balances: empty, positions: empty, openOrders: empty, fills: empty, reload: vi.fn() }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      routePreview,
      markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
    }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
// The routed review shows the words it is handed and the side of the order it would send.
vi.mock('./VenueRoutes', () => ({
  RoutedReview: ({ title, confirmLabel, intent }: { title: string; confirmLabel: string; intent: { side: string } }) => (
    <div data-testid="routed-review" data-side={intent.side}>
      <h2>{title}</h2>
      <button type="button">{confirmLabel}</button>
    </div>
  ),
  VenueRoutes: () => null,
  PrimaryLeverageRoutes: () => null,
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
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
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
  <ToastProvider stack closeLabel="Dismiss">
    <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
  </ToastProvider>
);
const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => ticket().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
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

/** A limit long of 0.01 at 58000, reviewed, and Confirm pressed with the venue's answer held back until `answer`. */
async function sendLong() {
  render(desk());
  await press(button(ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!, 'Limit'));
  type(field('Price'), '58000');
  type(field('Size (BTC)'), '0.01');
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

describe('the desk’s stack of notices', () => {
  let raise: ReturnType<typeof useToast>['add'] = () => '';
  function Raiser() {
    raise = useToast().add;
    return null;
  }
  const stack = () =>
    render(
      <ToastProvider stack closeLabel="Dismiss">
        <Raiser />
      </ToastProvider>,
    );
  const places = () => notices().map((n) => n.style.getPropertyValue('--toast-place'));

  it('holds at most 3, the newest in front and each one behind placed one further back', async () => {
    stack();
    expect(region().hasAttribute('data-stack')).toBe(true);
    for (const title of ['one', 'two', 'three', 'four']) await act(async () => void raise({ title }));
    expect(titles()).toEqual(['two', 'three', 'four']);
    expect(places()).toEqual(['2', '1', '0']);
  });

  it('each goes after 5s, and none goes while the pointer holds the stack open', async () => {
    vi.useFakeTimers();
    stack();
    await act(async () => void raise({ title: 'filled' }));
    await act(async () => void vi.advanceTimersByTime(3000));
    await act(async () => void region().dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(region().hasAttribute('data-open'), 'the pointer opens it into a list').toBe(true);
    await act(async () => void vi.advanceTimersByTime(10_000));
    expect(titles(), 'held while open').toEqual(['filled']);
    await act(async () => void region().dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
    expect(region().hasAttribute('data-open')).toBe(false);
    await act(async () => void vi.advanceTimersByTime(1999));
    expect(titles(), 'its time runs on from where it was held').toEqual(['filled']);
    await act(async () => void vi.advanceTimersByTime(1));
    expect(notices()).toHaveLength(0);
  });

  it('a notice on its way out leaves the page when its way out has played, even if that animation never ends', async () => {
    vi.useFakeTimers();
    const sheet = document.createElement('style');
    sheet.textContent = '[data-slot="toast"] { --toast-out: 200ms; }';
    document.head.append(sheet);
    try {
      stack();
      await act(async () => void raise({ title: 'filled', timeout: 1000 }));
      await act(async () => void vi.advanceTimersByTime(1000));
      expect(
        notices().map((n) => n.hasAttribute('data-leaving')),
        'its time is up: it is on its way out',
      ).toEqual([true]);
      await act(async () => void vi.advanceTimersByTime(200));
      expect(notices(), 'still drawn while its way out plays').toHaveLength(1);
      await act(async () => void vi.advanceTimersByTime(800));
      expect(notices(), 'no animationend came, and it is gone all the same').toHaveLength(0);
    } finally {
      sheet.remove();
    }
  });
});
