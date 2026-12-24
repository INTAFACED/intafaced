// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../venue-api';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { Loadable } from '../../../../data';
import { TestSessionProvider } from '../../../session';
import { TestPolledProvider, TestWalletProvider } from '../../../protocol';
import { TestVenueProvider } from '../../venue/venue.testkit';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
const TICKER_SNAPSHOT = {
  status: 'ready' as const,
  data: { value: { 'BTC/USDC': { last: '1', changePct: '0.02' } } },
  asOf: TEST_NOW_MS,
};
const snapshots = new Map<string, Loadable<unknown>>();
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => snapshots.get(key) ?? TICKER_SNAPSHOT,
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
  setDefaultPoller(null);
});

const OWNER = '0x1111111111111111111111111111111111111111';
const ACCOUNT_WIDE = /^(assets:|standing:|0x[0-9a-f]{40}:)/;
const world = vi.hoisted(() => ({
  balances: [] as Array<{ asset: string; free: string; locked: string; total: string }>,
  venue: 'on' as 'on' | 'off',
  signedIn: true,
  lotSize: '0.01',
  ask: '1.002',
  move: vi.fn<(action: unknown) => Promise<unknown>>(),
}));
const PAIRS = {
  venueId: 'test-hl',
  test: true,
  cash: [],
  cashReason: null,
  paused: false,
  assets: ['BTC', 'PURR', 'USDC'],
  restricted: [],
  pairs: ['PURR', 'BTC'].map((base) => ({
    symbol: `${base}/USDC`,
    base,
    quote: 'USDC',
    maxPerConvert: null,
    minOrderNotional: '10',
    get lotSize() {
      return world.lotSize;
    },
    tickSize: '0.0001',
  })),
};

const rest = {
  fn: (async () => undefined) as (...args: unknown[]) => Promise<unknown>,
};
const session = { required: false };
vi.mock('../futures/VenueProtect', () => ({
  useExitSigner: () => () =>
    session.required ? { refusal: { code: 'trade.venue_session_needed', message: 'Start a session first.' } } : { signer: undefined },
}));
vi.mock('../desk/VenueAccountPanel', () => ({ DepositDialog: () => <div data-testid="venue-deposit" /> }));
vi.mock('../../../account', () => ({ EmailProofNotice: () => null, TradingHoldReason: () => null }));

const { default: TradeBuyScreen } = await import('./index');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  session.required = false;
  world.venue = 'on';
  world.signedIn = true;
  world.lotSize = '0.01';
  world.ask = '1.002';
  snapshots.clear();
  snapshots.set('venue-market-states', { status: 'ready', data: { value: { markets: [] } }, asOf: TEST_NOW_MS });
  world.balances = [{ asset: 'USDC', free: '25', locked: '0', total: '25' }];
  rest.fn = () => new Promise(() => undefined);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const sheet = () => host.querySelector('[data-testid="cvt-card"]') as HTMLElement;
const amountBox = () => sheet().querySelector('input') as HTMLInputElement;
function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(amountBox(), value);
  amountBox().dispatchEvent(new Event('input', { bubbles: true }));
}
const button = (words: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === words) ?? null;
const VENUE_STATUS = {
  enabled: true,
  available: true,
  test: true,
  deposit: null,
  tradesSignedBy: 'session_key',
  venue: { id: 'test-hl', displayName: 'TEST venue' },
} as Partial<VenueUp> as VenueUp;
const render = (search = '', conversions: unknown[] = [], Screen = TradeBuyScreen, params: Record<string, string> = {}) =>
  act(async () =>
    root.render(
      <TestPolledProvider
        value={(_load, key) => ({
          data: (ACCOUNT_WIDE.test(key)
            ? null
            : key.startsWith('account-mode:')
              ? { value: { mode: 'standard', spot: null, perps: null }, asOf: new Date(TEST_NOW_MS).toISOString() }
              : key.endsWith('venue-pairs')
                ? PAIRS
                : key.includes('-price:')
                  ? { value: { symbol: 'BTC/USDC', bid: '0.999', ask: world.ask }, slippageCapBps: { known: true, value: '100' } }
                  : key.includes('-orders:')
                    ? { orders: [], value: [] }
                    : key.includes('-balances:')
                      ? { value: world.balances }
                      : key.startsWith('trade-wallet-cash:')
                        ? null
                        : { conversions }) as never,
          failure: null,
          reload: () => undefined,
        })}
      >
        <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: null, guard: null, wallets: [], sign: vi.fn() }}>
          <TestVenueProvider
            owner={OWNER}
            api={{}}
            actions={{ run: world.move, resend: world.move }}
            account={{
              balances: { data: { value: world.balances }, failure: null, reload: () => undefined },
              openOrders: { data: { value: [] }, failure: null, reload: () => undefined },
            }}
          >
            <TestSessionProvider
              value={{
                userId: world.signedIn ? 'u-test' : null,
                session: world.signedIn ? { userId: 'u-test' } : null,
                api: {
                  rest: (path: unknown, ...args: unknown[]) =>
                    path === '/venue/status'
                      ? Promise.resolve({ ok: true, data: world.venue === 'on' ? VENUE_STATUS : { enabled: false } })
                      : rest.fn(path, ...args),
                  call: () => new Promise(() => undefined),
                },
              }}
            >
              <Screen search={search} path="/trade/buy" params={params} />
            </TestSessionProvider>
          </TestVenueProvider>
        </TestWalletProvider>
      </TestPolledProvider>,
    ),
  );
const balance = (asset: string, free: string) => ({ asset, free, locked: '0', total: free });

const quote = (quoteKey: string) => ({
  quoteId: quoteKey,
  venueId: 'test-hl',
  test: true,
  owner: OWNER,
  market: 'BTC/USDC',
  side: 'buy',
  from: 'USDC',
  to: 'BTC',
  spend: '20',
  size: '19.9',
  maxCost: '19.98',
  bestPrice: { price: '1.002', asOf: new Date(TEST_NOW_MS).toISOString() },
  limitPrice: '1.012',
  slippageBps: 100,
  builderFee: { kind: 'none', reason: 'buy' },
  venueFee: { known: true, asset: 'BTC', amount: '0.02' },
  fill: { known: true, amount: '19.94', averagePrice: '1.003' },
  held: false,
  freshUntil: new Date(TEST_NOW_MS + 15_000).toISOString(),
  createdAt: new Date(TEST_NOW_MS).toISOString(),
  cashLeg: null,
});

describe('/trade/buy on the venue (the beta)', () => {
  // Catches: a link for an unavailable asset silently pricing the first coin in the list.

  // Catches: a typed budget being presented as a final price before a fee is quoted.
  // Catches: switching sides drops the chosen coin from the address, reopening a different ticket after refresh.

  // Catches: the Trade sheet drawn as a page with no close key, opening on PURR while Bitcoin is listed, with the wallet and session blocks on its face; a screen's layout and its first coin are run-time choices no type or schema sees.

  // Catches: the sheet refusing a buy as "not enough" or asking for a deposit while the same account holds the USDC on its futures side, or moving more than the buy needs.
  it('offers to move the missing USDC from the futures side, and only that much', async () => {
    world.balances = [balance('USDC', '5'), balance('USDC-PERP', '20')];
    world.move.mockReset().mockResolvedValue({ kind: 'outcome', outcome: { accepted: true } });
    await render();
    await act(async () => type('18'));
    expect(sheet().textContent).toContain('Not enough USDC. You have 5.00 available.');
    expect(button('Review buy')).toBeNull();
    await act(async () => button('Move 13.00 USDC')!.click());
    expect(world.move).not.toHaveBeenCalled();
    expect(sheet().textContent).toContain('From futures to spot · 7.00 USDC stays in futures');
    await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    await act(async () => {
      button('Confirm move')!.click();
      button('Confirm move')!.click();
    });
    expect(world.move.mock.calls.map((call) => call[0])).toMatchObject([
      { kind: 'spot_perps_transfer', direction: 'perps_to_spot', asset: 'USDC', amount: '13' },
    ]);
    world.balances = [balance('USDC', '0')];
    await render();
    expect(button('Deposit USDC')).not.toBeNull();
  });

  // Catches: a review that sends as it closes, or a move that stays half done after Cancel.

  // Catches: a move whose answer was lost leaving a dead key, or being sent again as a new move.
  it('a move whose answer is lost is unknown, and the next press asks about the same move', async () => {
    world.balances = [balance('USDC', '5'), balance('USDC-PERP', '20')];
    world.move
      .mockReset()
      .mockRejectedValueOnce(new Error('TEST gone'))
      .mockResolvedValue({ kind: 'outcome', outcome: { accepted: true } });
    await render();
    await act(async () => type('18'));
    await act(async () => button('Move 13.00 USDC')!.click());
    await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    await act(async () => button('Confirm move')!.click());
    expect(sheet().textContent).toContain('We couldn’t confirm the move');
    await act(async () => button('Check the move')!.click());
    expect(world.move).toHaveBeenCalledTimes(2);
    const [first, second] = world.move.mock.calls.map(([action]) => (action as { moveKey: string }).moveKey);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  // Catches: a move out of futures leaving on the first press on the phone, while the desk asks first; one component draws both and only the screen's width differs.

  // Catches: an error before anything is typed, in place of where the customer's USDC is and what moves it.

  // Catches: reporting another fill as this order, resubmitting an already settled order, or losing the fee and return paths.
  it('reopens the matching confirmed fill once and links to Activity and Money', async () => {
    const at = new Date(TEST_NOW_MS).toISOString();
    const fill = {
      actionKey: 'done',
      quoteId: 'filled',
      kind: 'instant',
      side: 'buy',
      market: 'BTC/USDC',
      from: 'USDC',
      to: 'BTC',
      venueClientOrderId: 'order-1',
      limitPrice: '1.012',
      state: 'filled',
      fills: 1,
      acceptedAt: at,
      filledAt: at,
      paid: { asset: 'USDC', amount: '20' },
      received: { asset: 'BTC', amount: '19.9' },
      venueFee: { asset: 'USDC', amount: '0.02' },
      builderFee: null,
    };
    const requests: string[] = [];
    rest.fn = async (path, _schema, options) => {
      requests.push(String(path));
      if (path === '/venue/convert/quote') return { ok: true, data: quote((options as { body: { quoteKey: string } }).body.quoteKey) };
      if (path === '/venue/convert/accept')
        return {
          ok: true,
          data: {
            actionKey: 'done',
            signed: true,
            reused: true,
            prepared: { venueClientOrderId: fill.venueClientOrderId },
            lastOutcome: { definite: true, accepted: true, order: null },
          },
        };
      return new Promise(() => undefined);
    };
    await render('?asset=BTC', [{ ...fill, actionKey: 'other', received: { asset: 'BTC', amount: '999' } }, fill]);
    await act(async () => type('20'));
    await act(async () => button('Review buy')!.click());
    await act(async () => button('Confirm buy')!.click());
    const receipt = sheet().querySelector('[data-testid="cvt-receipt"]')!;
    expect(receipt.getAttribute('data-client-id')).toBe(fill.venueClientOrderId);
    expect(receipt.textContent).toContain('19.9 BTC');
    expect(receipt.textContent).toContain('0.02 USDC');
    expect(receipt.textContent).not.toContain('999');
    expect(receipt.querySelector('a[href="/money/activity?tab=all"]')).not.toBeNull();
    expect(receipt.querySelector('a[href="/money"]')).not.toBeNull();
    expect(requests.filter((path) => path.endsWith('/accept') || path.endsWith('/submit'))).toEqual(['/venue/convert/accept']);
  });

  // Catches: offering a confirmation when only a trading session can sign, or accepting an order during recovery.

  // Catches: a valid but unrelated quote reaching Confirm. The schema cannot compare the reply with the trader's request.
  it('refuses unrelated quotes and lets the trader review the original amount again', async () => {
    const answers = [
      { market: 'PURR/USDC' },
      { spend: '200' },
      { side: 'sell' },
      { owner: 'other' },
      { quoteId: 'old' },
      { venueId: 'other' },
      { test: false },
      { from: 'ETH' },
      { to: 'ETH' },
    ];
    const attempts = answers.length;
    rest.fn = async (path: unknown, _schema: unknown, options: unknown) => {
      if (path !== '/venue/convert/quote') return new Promise(() => undefined);
      const { quoteKey } = (options as { body: { quoteKey: string } }).body;
      return { ok: true, data: { ...quote(quoteKey), ...answers.shift() } };
    };
    await render();
    await act(async () => type('20'));
    for (let i = 0; i < attempts; i++) {
      await act(async () => button('Review buy')!.click());
      expect(button('Confirm buy')).toBeNull();
      expect(sheet().textContent).toContain('different request');
    }
    await act(async () => button('Review buy')!.click());
    expect(sheet().textContent).toContain('Review your buy');
  });

  // Catches: an amount of the buy sheet that is rounded, or rounded the other way (#17294): every figure is text to a type, the schema
  // takes any amount, and the tests of the sums behind them never look at what the sheet asks for and draws.
  it.each([
    // 19.777 at no more than 1.0123 is 20.0202571, asked for in six places and never less than it takes
    {
      search: '?asset=BTC',
      inCoin: true,
      typed: '19.777',
      asked: '20.020258',
      answer: {
        size: '19.777',
        maxCost: '20.0202571',
        fill: { known: true, amount: '19.777', averagePrice: '1.0023' },
        venueFee: { known: true, asset: 'BTC', amount: '0.0138439' },
      },
      form: ['Up to 20.0202571 USDC', '0.0138439 BTC'],
      review: { spend: '20.0202571 USDC', 'get-about': '19.7631561 BTC', 'venue-fee': '0.0138439 BTC' },
    },
    {
      search: '?asset=BTC',
      typed: '25.55',
      asked: '25.55',
      answer: {
        size: '25.239',
        maxCost: '25.5494397',
        fill: { known: true, amount: '25.239', averagePrice: '1.0023' },
        venueFee: { known: true, asset: 'BTC', amount: '0.0176673' },
      },
      form: ['Up to 25.5494397 USDC', '0.0176673 BTC', '0.0005603 USDC'],
      review: { spend: '25.5494397 USDC', 'get-about': '25.2213327 BTC', 'venue-fee': '0.0176673 BTC' },
    },
    // 19.777 at 0.99913 is 19.75979401, less both fees
    {
      search: '?asset=BTC&side=sell',
      typed: '19.777',
      asked: '19.777',
      answer: {
        size: '19.777',
        maxCost: '19.777',
        fill: { known: true, amount: '19.777', averagePrice: '0.99913' },
        venueFee: { known: true, asset: 'USDC', amount: '0.0138318558' },
        builderFee: { kind: 'quote_asset', bps: '10', amount: { known: true, value: '0.0197597941' } },
      },
      form: ['19.72 USDC', '0.0138318558 USDC', '0.0197597941 USDC'],
      review: {
        spend: '19.777 BTC',
        'get-about': '19.7262023601 USDC',
        'venue-fee': '0.0138318558 USDC',
        'builder-fee': '0.0197597941 USDC',
      },
    },
  ])('asks for and shows the exact amounts of $typed in $search', async ({ search, inCoin, typed, asked, answer, form, review }) => {
    world.lotSize = '0.001';
    world.ask = '1.0023';
    world.balances = [balance('USDC', '1000'), balance('BTC', '1000')];
    const amounts: string[] = [];
    rest.fn = async (path, _schema, options) => {
      if (path !== '/venue/convert/quote') return new Promise(() => undefined);
      const { quoteKey, amount, from, to } = (options as { body: Record<'quoteKey' | 'amount' | 'from' | 'to', string> }).body;
      amounts.push(amount);
      const side = from === 'USDC' ? 'buy' : 'sell';
      return { ok: true, data: { ...quote(quoteKey), side, from, to, spend: amount, ...answer } };
    };
    await render(search);
    if (inCoin) await act(async () => button('Enter in BTC')!.click());
    await act(async () => type(typed));
    await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    expect(amounts).toEqual([asked]);
    for (const figure of form) expect(sheet().textContent).toContain(figure);
    await act(async () => button(search.endsWith('sell') ? 'Review sell' : 'Review buy')!.click());
    for (const [line, figure] of Object.entries(review))
      expect(sheet().querySelector(`[data-testid="cvt-review"] [data-line="${line}"]`)?.textContent, line).toContain(figure);
  });

  // Catches: a buy the venue refuses at accept still showing a receipt, or accepting a quote other than the one reviewed; the accept's failure branch runs only against a venue answer, which types do not model.
});
