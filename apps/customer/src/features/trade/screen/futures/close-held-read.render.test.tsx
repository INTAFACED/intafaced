// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewReady, TEST_ACCOUNT, testPositionRef } from '../../../../actions/review/review.testkit';
import type { ApiClient } from '../../../../shared/api';
import type { ReviewedOrder } from '@intafaced/contracts/trade-venue-review-procedures';
import type { Ref } from '@intafaced/contracts/actions/ref';
import { venueApi, type VenueMarket, type VenuePosition, type VenueUp } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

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
const positions = vi.fn();
const quote = vi.fn<(asked: { target: Ref; order: ReviewedOrder }) => Promise<unknown>>();
const run = vi.fn();
const bestPrices = vi.fn();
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

const said = <T,>(data: T) => ({ ok: true, data });
const HELD = said({
  state: 'refused',
  code: 'trade.venue.venue_down',
  message: "info clearinghouseState not sent: the venue's rate limit holds reads for 9 s more",
  retryAfterSeconds: 9,
});

const PREVIEW = {
  venueId: 'hyperliquid',
  asOf: ASOF,
  value: {
    symbol: 'ETH-PERP',
    kind: 'perpetual' as const,
    lock: { asset: 'USDC', amount: '0' },
    role: 'taker' as const,
    venueFee: { known: true as const, value: { asset: 'USDC', amount: '0.0675' } },
    builderFee: { known: true as const, value: { asset: 'USDC', amount: '0' } },
    perpetual: null,
  },
};
const ADDRESSED = said({
  state: 'ready',
  account: TEST_ACCOUNT,
  asOf: ASOF,
  positions: [{ ref: testPositionRef('hyperliquid', 'ETH-PERP', 'long'), symbol: 'ETH-PERP', side: 'long', size: '0.05' }],
});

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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  host = document.createElement('div');
  document.body.append(host);
  bestPrices.mockReset();
  bestPrices.mockResolvedValue({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'ETH-PERP', bid: '2999.9', ask: '3000' }, slippageCapBps: { known: true, value: '50' } },
  });
  positions.mockReset().mockResolvedValue(ADDRESSED);
  call.mockImplementation((record: { readonly path: string }, input: { target: Ref; order: ReviewedOrder }) =>
    record.path === 'venueReview.quote' ? quote(input) : positions(),
  );
  quote.mockReset().mockImplementation(async ({ target, order }) => said(reviewReady({ target, order, preview: PREVIEW })));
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

const partial = <T,>(x: Partial<T>): T => x as T;
const call = vi.fn();
const reviewOpen = () => document.querySelector<HTMLElement>('[data-testid="venue-close-review"]');

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        wallet={{}}
        risk
        resource
        actions={{ run, resend: vi.fn() }}
        api={{ ...venueApi(partial<ApiClient>({ call })), bestPrices }}
        account={{
          balances: EMPTY_LIST,
          positions: { data: { asOf: ASOF, value: held.positions }, failure: null, reload: vi.fn() },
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
  expect(row).not.toBeNull();
  const close = [...row.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close"] button')].find(
    (b) => b.textContent?.trim() === 'Close 40%',
  )!;
  return { row, close };
}

function expectNoRefusalWords() {
  const text = document.body.textContent ?? '';
  expect(text).not.toMatch(/refused|not sent: info|clearinghouseState|The close was not sent/);
  expect(document.querySelector('[data-testid="venue-close-refused"]')).toBeNull();
}

const pressClose = (close: HTMLButtonElement) =>
  act(async () => {
    close.click();
    await vi.advanceTimersByTimeAsync(0);
  });
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const line = (name: string) => reviewOpen()?.querySelector<HTMLElement>(`[data-line="${name}"]`);
const confirmClose = () => [...reviewOpen()!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Confirm close')!;

describe('a close that meets a held account read waits for it and goes on by itself', () => {
  // Catches: a close refused because the venue holds its reads for a moment, so the trader has to notice and press again.
  it('the account read held for 9 s: Close pressed once shows the wait, and the review opens once it has passed', async () => {
    positions.mockResolvedValueOnce(HELD);
    const { row, close } = render();
    await pressClose(close);
    const waiting = row.querySelector<HTMLElement>('[data-testid="venue-close-waiting"]');
    expect(waiting?.getAttribute('role')).toBe('status');
    expect(waiting?.textContent).toBe(
      'Waiting 9 seconds for the venue’s request limit. The review opens by itself; nothing is sent until you confirm.',
    );
    expect(close.disabled).toBe(true);
    expect(reviewOpen()).toBeNull();
    expectNoRefusalWords();

    await later(8_999);
    expect(positions).toHaveBeenCalledTimes(1);
    expect(reviewOpen()).toBeNull();

    await later(1);
    expect(positions).toHaveBeenCalledTimes(2);
    expect(quote.mock.calls[0]![0]).toMatchObject({
      target: testPositionRef('hyperliquid', 'ETH-PERP', 'long'),
      order: { kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', amount: '0.02', reduceOnly: true },
    });
    expect(line('close-size')?.dataset.value).toBe('0.02');
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
    expect(close.disabled).toBe(false);
    expectNoRefusalWords();
  });

  // Catches: a trader who can't get out of a position because the venue won't let us read it again.
  it.each([
    ['the position can’t be read', () => positions.mockResolvedValue(HELD), 0],
    ['the review can’t be read', () => quote.mockResolvedValue(HELD), 1],
  ])(
    'issue 13524: held past the close’s wait, %s: it can be closed from the last figures, marked with their time',
    async (_, hold, quotes) => {
      hold();
      run.mockResolvedValue({ kind: 'refused', code: 'test', message: 'TEST', beforeWallet: true });
      const { row, close } = render();
      await pressClose(close);
      await later(15_000);
      expect(line('close-size')?.dataset.value).toBe('0.02');
      expect(line('close-side')?.dataset.value).toBe('sell');
      expect(line('venue-fee')?.textContent).toBe('not known');
      expect(reviewOpen()?.querySelector('[data-testid="venue-close-last-figures"]')?.textContent).toBe(
        'The venue’s request limit still holds its reads, so this review is from the last figures, read at the time below, and its fees are not known. It can only shrink your position.',
      );
      const readAt = document.querySelector('[data-testid="venue-positions"] [data-testid="venue-as-of"]')?.textContent;
      expect(readAt).toBeTruthy();
      expect(reviewOpen()?.querySelector('[data-testid="venue-as-of"]')?.textContent).toBe(readAt);
      expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
      expect(close.disabled).toBe(false);
      expectNoRefusalWords();
      const asked = positions.mock.calls.length;
      await later(60_000);
      expect(positions).toHaveBeenCalledTimes(asked);
      expect(quote.mock.calls.length > 0).toBe(quotes > 0);

      expect(run).not.toHaveBeenCalled();
      await act(async () => {
        confirmClose().click();
        confirmClose().click();
      });
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0]![0]).toMatchObject({ side: 'sell', amount: '0.02', reduceOnly: true });
      expect(reviewOpen()).toBeNull();
    },
  );

  // Catches: a position that is already closed offered for closing again from the last figures on the screen.
  it('a position the venue no longer lists is said to be closed, and opens no window', async () => {
    positions.mockResolvedValue(said({ ...ADDRESSED.data, positions: [] }));
    const { row, close } = render();
    await pressClose(close);
    expect(row.querySelector('[data-testid="venue-close-refused"]')?.textContent).toContain('your ETH-PERP position is already closed');
    expect(reviewOpen()).toBeNull();
  });

  // Catches: a real refusal asked again and again as if it were a wait.
  it('a refusal that is not a hold is shown at once and never asked again', async () => {
    positions.mockResolvedValue(
      said({
        state: 'refused',
        code: 'trade.venue.venue_rejected',
        message: 'TEST: the venue rejected this size',
        retryAfterSeconds: null,
      }),
    );
    const { row, close } = render();
    await pressClose(close);
    expect(row.querySelector('[data-testid="venue-close-refused"]')?.textContent).toBe(
      'The close was not sent: TEST: the venue rejected this size',
    );
    expect(row.querySelector('[data-testid="venue-close-waiting"]')).toBeNull();
    await later(60_000);
    expect(positions).toHaveBeenCalledTimes(1);
  });

  // Catches: reads that go on after the trader left the desk, spending the request limit others wait for.
  it('a close that leaves the page while it waits asks the venue nothing more', async () => {
    positions.mockResolvedValue(HELD);
    const { close } = render();
    await pressClose(close);
    expect(positions).toHaveBeenCalledTimes(1);
    const mounted = root!;
    root = null;
    act(() => mounted.unmount());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(positions).toHaveBeenCalledTimes(1);
  });
});
