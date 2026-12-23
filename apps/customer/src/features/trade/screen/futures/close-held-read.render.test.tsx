// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import { venueApi, type VenueMarket, type VenuePosition, type VenueUp } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import type { SharedRead } from '../../venue/shared-read';

const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-05T04:34:00Z';
const held = { positions: [] as VenuePosition[] };
const rest = vi.fn();
const bestPrices = vi.fn();
const run = vi.fn();
const EMPTY_LIST = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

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
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = venue.positions.find((p) => p.side === 'long');
  if (!long) throw new Error('the recording holds no long after its fifth action');
  held.positions = [{ ...long, symbol: ETH.symbol, size: '0.05' }];
});

beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  host = document.createElement('div');
  document.body.append(host);
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'ETH-PERP', bid: '2999.9', ask: '3000' }, slippageCapBps: { known: true, value: '50' } },
  });
  rest.mockReset();
  run.mockReset();
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  vi.useRealTimers();
  setDefaultPoller(null);
});

const previews = () => rest.mock.calls.filter(([path]) => path === '/venue/preview');

function render(
  positions: Partial<SharedRead<{ asOf: string; value: VenuePosition[] }>> = { data: { asOf: ASOF, value: held.positions } },
) {
  root ??= createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        wallet={{}}
        risk
        resource
        actions={{ run, resend: vi.fn() }}
        api={{ ...venueApi({ rest: rest as ApiClient['rest'] } as ApiClient), bestPrices }}
        account={{
          balances: EMPTY_LIST,
          positions: { data: null, failure: null, reload: vi.fn(), ...positions },
          openOrders: EMPTY_LIST,
          fills: EMPTY_LIST,
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: [ETH] }, failure: null, reload: vi.fn() };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="ETH-PERP" frame={flatFrame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
  const row = host.querySelector<HTMLElement>('[data-testid="venue-positions"] tr[data-symbol="ETH-PERP"]')!;
  expect(row === null).toBe(positions.data?.value.length === 0);
  if (row === null) return { row, close: row };
  const close = [...row.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close"] button')].find(
    (b) => b.textContent?.trim() === 'Close 100%',
  )!;
  return { row, close };
}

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
    const waiting = row.querySelector<HTMLElement>('[data-testid="venue-close-waiting"]');
    expect(waiting?.getAttribute('role')).toBe('status');
    expect(waiting?.textContent).toBe(
      'Waiting 9 seconds for the venue’s request limit. The review opens by itself; nothing is sent until you confirm.',
    );
    expect(close.disabled).toBe(true);
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();
    expectNoRefusalWords();
    expect(previews()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_999);
    });
    expect(previews()).toHaveLength(1);
    expect(document.querySelector('[data-testid="venue-close-review"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(previews()).toHaveLength(2);
    const [first, second] = previews().map(([, , opts]) => (opts as { body: { intent: { clientOrderKey: string } } }).body);
    expect(second).toEqual(first);
    expect(second!.intent).toMatchObject({ kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', amount: '0.05', reduceOnly: true });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');
    expect(review).not.toBeNull();
    expect(review!.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.05');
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
      await vi.advanceTimersByTimeAsync(15_000);
    });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');
    expect(review).not.toBeNull();
    expect(review!.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.05');
    expect(review!.querySelector('[data-line="close-side"]')?.getAttribute('data-value')).toBe('sell');
    expect(review!.querySelector('[data-line="venue-fee"]')?.textContent).toBe('not known');
    expect(review!.querySelector('[data-testid="venue-close-last-figures"]')?.textContent).toBe(
      'The venue’s request limit still holds its reads, so this review is from the last figures, read at the time below, and its fees are not known.',
    );
    expect(review!.querySelector('[data-testid="venue-as-of"]')?.textContent).toBe(
      document.querySelector('[data-testid="venue-positions"] [data-testid="venue-as-of"]')?.textContent,
    );
    expect(review!.querySelector('[data-testid="venue-as-of"]')?.textContent).toBeTruthy();
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
    expect(close.disabled).toBe(false);
    expectNoRefusalWords();
    const asked = previews().length;
    for (const ms of [30_000, 30_000])
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    expect(previews()).toHaveLength(asked + 2);
    expect(document.querySelector('[data-testid="venue-close-last-figures"]')).not.toBeNull();
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Confirm close');
    expect(confirm?.disabled).toBe(false);
    expectNoRefusalWords();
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

describe('a close of a position the desk keeps from the venue’s last answer', () => {
  // Catches: a close priced and signed for the size of minutes ago while the venue is silent; the row looks open, the review opens and the order is valid, so types and the venue accept it.
  it('reads the position again before the review and before the signature, and signs nothing while it gets no answer', async () => {
    const silent: ApiResult<never> = { ok: false, reason: 'unreachable', code: 'TEST', message: 'no answer' };
    let answer: ApiResult<unknown> = silent;
    rest.mockImplementation(async (path: string) => (path === '/venue/preview' ? { ok: true, data: PREVIEW } : answer));
    const { row, close } = render({ data: null, failure: silent, lastSaid: { asOf: ASOF, value: held.positions } });
    const press = async (key: HTMLButtonElement | undefined) =>
      act(async () => {
        key!.click();
        await vi.advanceTimersByTimeAsync(1_000);
      });
    const review = () => document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');
    const confirm = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Confirm close');

    await press(close);
    expect(review()).toBeNull();
    expect(previews()).toHaveLength(0);
    expect(row.querySelector('[data-testid="venue-close-refused"]')?.textContent).toContain('could not be read again');

    answer = { ok: true, data: { venueId: 'hyperliquid', asOf: ASOF, value: [{ ...held.positions[0], size: '0.03' }] } };
    await press(close);
    expect(review()?.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.03');

    answer = silent;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await press(confirm());
    expect(document.querySelector('[data-testid="send-review-problem"]')?.textContent).toContain('could not be read again');
    expect(run).not.toHaveBeenCalled();
  });
});

describe('a close the venue never answered', () => {
  // Catches: a new position offered the size of a close that was asked for the one before it; each amount is valid, so types and the venue accept it.
  it('ends with the position it was asked for, and a new one is closed by its own size', async () => {
    const long = held.positions[0]!;
    const at = (size: string | null) => ({ data: { asOf: ASOF, value: size === null ? [] : [{ ...long, size }] } });
    let open = at('0.05');
    rest.mockImplementation(async (path: string) => ({ ok: true, data: path === '/venue/preview' ? PREVIEW : open.data }));
    run.mockResolvedValue({ kind: 'unknown', clientOrderId: null, nonce: null });
    // In steps, because the page is only drawn again between two of them.
    const pass = async () => {
      for (let step = 0; step < 10; step++) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    };
    const review = () => document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');
    const askFor = async (percent: string) => {
      const field = host.querySelector<HTMLInputElement>('[data-testid="venue-close"] input')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, percent);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === `Close ${percent}%`)!.click());
      await pass();
      return review()?.querySelector('[data-line="close-size"]')?.getAttribute('data-value');
    };

    render(open);
    expect(await askFor('50')).toBe('0.025');
    act(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Confirm close')!.click());
    await pass();
    expect(run).toHaveBeenCalledTimes(1);
    expect(await askFor('40')).toBe('0.025');
    act(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click());

    render((open = at(null)));
    render((open = at('0.08')));
    expect(await askFor('40')).toBe('0.032');
  });
});
