// @vitest-environment happy-dom
// A close that meets a read the venue's request limit holds waits for it and goes on by itself. The door answers
// the close's preview 503 with the hold's end (`retryAfterSeconds`: 9), as svc-trade does for the adapter's held
// `clearinghouseState`; the trader presses Close once, sees the wait, and the review opens once the 9 seconds have passed,
// with no "refused", no "not sent: info" and no read's internal name shown at any point.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { venueApi, type VenueMarket, type VenuePosition, type VenueUp } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, held, rest, bestPrices } = vi.hoisted(() => ({
  ASOF: '2026-12-05T04:34:00Z',
  /** The account as the venue answered it: set in `beforeAll` from a recorded run. */
  held: { positions: [] as VenuePosition[] },
  rest: vi.fn(),
  bestPrices: vi.fn(),
}));

vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    if (key === 'venue-markets') return { data: { asOf: ASOF, value: [ETH] }, failure: null, reload: vi.fn() };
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
      positions: { data: { asOf: ASOF, value: held.positions }, failure: null, reload: vi.fn() },
      openOrders: empty,
      fills: empty,
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    // The app's own venue door over a fake connection: its preview is the real one, waiting through a held read.
    useVenueApi: () => ({ ...venueApi({ rest: rest as ApiClient['rest'] } as ApiClient), bestPrices }),
  };
});
// The positions table's last-price column reads the venue's tickers, a read with no part in a close: still loading here.
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'loading' }),
}));
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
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
  closeSlippageBps: 50,
};

const ETH: VenueMarket = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 250_000,
  tickSize: '0.1',
  lotSize: '0.0001',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '3000' },
  funding: { known: false },
};

/** What svc-trade answers while the adapter's `clearinghouseState` read is held: 503, nothing sent, the hold's 9 s. */
const HELD: ApiResult<never> = {
  ok: false,
  reason: 'uncertain',
  status: 503,
  code: 'trade.venue.venue_down',
  message: "info clearinghouseState not sent: the venue's rate limit holds reads for 9 s more",
  retryAfterSeconds: 9,
};

const PREVIEW = {
  venueId: 'hyperliquid',
  asOf: ASOF,
  value: {
    symbol: 'ETH-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: '0' },
    role: 'taker',
    venueFee: { known: true, value: { asset: 'USDC', amount: '0.0675' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
    perpetual: null,
  },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeAll(async () => {
  // The venue's own answer: J-derivatives-03's account after its fifth action holds an ETH long, the one closed below.
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = venue.positions.find((p) => p.side === 'long');
  if (!long) throw new Error('the recording holds no long after its fifth action');
  held.positions = [{ ...long, symbol: ETH.symbol, size: '0.05' }];
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  host = document.createElement('div');
  document.body.append(host);
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'ETH-PERP', bid: '2999.9', ask: '3000' }, slippageCapBps: { known: true, value: '50' } },
  });
  rest.mockReset();
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  vi.useRealTimers();
});

/** The previews the door was asked for, in order. */
const previews = () => rest.mock.calls.filter(([path]) => path === '/venue/preview');

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="ETH-PERP" frame={flatFrame} />),
  );
  const row = host.querySelector<HTMLElement>('[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"]')!;
  expect(row).not.toBeNull();
  const close = [...row.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close"] button')].find(
    (b) => b.textContent?.trim() === 'Close 40%',
  )!;
  return { row, close };
}

/** Nothing a trader reads says the wait was a refusal, or names the venue's internal read. */
function expectNoRefusalWords() {
  const text = document.body.textContent ?? '';
  expect(text).not.toMatch(/refused|not sent: info|clearinghouseState|The close was not sent/);
  expect(document.querySelector('[data-testid="venue-close-refused"]')).toBeNull();
}

describe('a close that meets a held account read waits for it and goes on by itself', () => {
  it('the account read held for 9 s: Close pressed once shows the wait, and the review opens once it has passed', async () => {
    rest.mockImplementation(async (path: string) => {
      if (path !== '/venue/preview') throw new Error(`unexpected call ${path}`);
      return previews().length === 1 ? HELD : { ok: true, data: PREVIEW };
    });
    const { row, close } = render();
    await act(async () => {
      close.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    // The wait shows, and Close is off while it lasts: one press is enough.
    const waiting = row.querySelector<HTMLElement>('[data-testid="venue-close-waiting"]');
    expect(waiting?.getAttribute('role')).toBe('status');
    expect(waiting?.textContent).toBe(
      'Waiting 9 seconds for the venue’s request limit. The review opens by itself; nothing is sent until you confirm.',
    );
    expect(close.disabled).toBe(true);
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();
    expectNoRefusalWords();
    expect(previews()).toHaveLength(1);

    // Not asked again before the hold ends.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_999);
    });
    expect(previews()).toHaveLength(1);
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    // Asked once more, the same close (one client order key), and the review is open with nothing pressed again.
    expect(previews()).toHaveLength(2);
    const [first, second] = previews().map(([, , opts]) => (opts as { body: { intent: { clientOrderKey: string } } }).body);
    expect(second).toEqual(first);
    expect(second!.intent).toMatchObject({ kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', amount: '0.02', reduceOnly: true });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');
    expect(review).not.toBeNull();
    expect(review!.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.02');
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
    expect(close.disabled).toBe(false);
    expectNoRefusalWords();
  });

  it("issue 13524: reads held past the close's wait: the review opens from the last figures, marked with their time", async () => {
    rest.mockResolvedValue(HELD);
    const { row, close } = render();
    await act(async () => {
      close.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).not.toBeNull();
    await act(async () => {
      // A close waits through holds for at most 15 s (`CLOSE_HOLD_WAIT_MAX_MS`), not the five minutes a ticket's preview may.
      await vi.advanceTimersByTimeAsync(15_000);
    });
    // Never left waiting on a read it can't get: the review is open from the position's last figures.
    const review = document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');
    expect(review).not.toBeNull();
    expect(review!.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.02');
    expect(review!.querySelector('[data-line="close-side"]')?.getAttribute('data-value')).toBe('sell');
    expect(review!.querySelector('[data-line="venue-fee"]')?.textContent).toBe('not known');
    expect(review!.querySelector('[data-testid="venue-close-last-figures"]')?.textContent).toBe(
      'The venue’s request limit still holds its reads, so this review is from the last figures, read at the time below, and its fees are not known.',
    );
    // Marked with the time of the last figures: the positions read's own time.
    expect(review!.querySelector('[data-testid="venue-as-of"]')?.textContent).toBe(
      document.querySelector('[data-testid="venue-positions"] [data-testid="venue-as-of"]')?.textContent,
    );
    expect(review!.querySelector('[data-testid="venue-as-of"]')?.textContent).toBeTruthy();
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
    expect(close.disabled).toBe(false);
    expectNoRefusalWords();
    // Asked no more once the review is open.
    const asked = previews().length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(previews()).toHaveLength(asked);
  });

  it('a refusal that is not a hold is shown at once and never asked again', async () => {
    rest.mockResolvedValue({
      ok: false,
      reason: 'error',
      status: 422,
      code: 'trade.venue.venue_rejected',
      message: 'TEST: the venue rejected this size',
    });
    const { row, close } = render();
    await act(async () => {
      close.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(row.querySelector('[data-testid="venue-close-refused"]')?.textContent).toBe(
      'The close was not sent: TEST: the venue rejected this size',
    );
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(previews()).toHaveLength(1);
  });

  it('a close that leaves the page while it waits asks the venue nothing more', async () => {
    rest.mockResolvedValue(HELD);
    const { close } = render();
    await act(async () => {
      close.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(previews()).toHaveLength(1);
    const mounted = root!;
    root = null;
    act(() => mounted.unmount());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(previews()).toHaveLength(1);
  });
});
