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
    lotSize: '0.01',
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
const { default: TradeConvertScreen } = await import('../convert');
const { default: TradeDeskScreen } = await import('../desk');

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
                  ? { value: { symbol: 'BTC/USDC', bid: '0.999', ask: '1.002' }, slippageCapBps: { known: true, value: '100' } }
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

describe('a visitor on a phone who never signed in, where only the venue lists coins (#16477)', () => {
  const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
  const laptop = { width: window.innerWidth, height: window.innerHeight };
  afterEach(() => {
    act(() => root.render(null));
    page.setViewport(laptop);
  });
  const listing = { opensAt: '2026-11-24T09:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false };
  const purr = { symbol: 'PURR-USDC', kind: 'spot', baseAsset: 'PURR', quoteAsset: 'USDC', tickSize: '0.0001', lotSize: '1' };
  beforeEach(() => {
    page.setViewport({ width: 390, height: 844 });
    world.signedIn = false;
    snapshots.set('markets', { status: 'empty' });
    const brent = { symbol: 'BRENT/USD', base: 'BRENT', quote: 'USD', lot: '1' };
    snapshots.set('otc-pairs', { status: 'ready', data: [brent], asOf: TEST_NOW_MS });
    const markets = [{ ...purr, status: 'trading', session: { known: false }, listing }];
    snapshots.set('venue-market-states', { status: 'ready', data: { value: { markets } }, asOf: TEST_NOW_MS });
    const purrNow = { symbol: 'PURR-USDC', last: '0.2145', changePct: '0.02' };
    snapshots.set('venue-tickers', { status: 'ready', data: { value: { 'PURR-USDC': purrNow } }, asOf: TEST_NOW_MS });
  });

  // Catches: Buy and Convert answering a visitor on a phone with only a sign-in card, while the laptop shows a price and an amount to try (#16700)
  it.each([
    ['Buy', TradeBuyScreen, 'buy-card'],
    ['Convert', TradeConvertScreen, 'cvt-card'],
  ])('%s shows the price and takes an amount before any sign-in', async (_name, Screen, card) => {
    await render('?asset=PURR', [], Screen);
    expect(host.querySelector('[data-testid="visitor-price"]')?.textContent).toContain('0.2145');
    expect(host.querySelector(`[data-testid="${card}"] input`)).not.toBeNull();
  });

  // Catches: the Buy card saying "≈ 465 PURR" and "You get about: not known" about the same amount, as every visitor met
  it('says once, before fees, what a typed amount brings', async () => {
    await render('?asset=PURR');
    const box = host.querySelector('[data-testid="buy-card"] input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '100');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const text = host.querySelector('[data-testid="buy-card"]')!.textContent;
    expect(text).toMatch(/You get about≈ \d+ PURR before fees/);
    expect(text).not.toMatch(/You get aboutnot known|What this will cost|Most you can pay/);
  });

  // Catches: a coin that Markets lists as open ending in "No coin matches", and the Sell page offering only to buy (#16477); which list a visitor's coin is looked up in is a run-time choice no type sees.
  it.each([
    ['?asset=PURR', 'Sign in to buy', '/trade/buy?asset=PURR&side=buy'],
    ['?asset=PURR&side=sell', 'Sign in to sell', '/trade/buy?asset=PURR&side=sell'],
    ['?side=sell', 'Sign in to sell', '/trade/buy?asset=PURR&side=sell'],
  ])('%s offers %s and comes back to that form', async (search, words, back) => {
    await render(search);
    expect(host.textContent).toContain(words);
    const links = [...host.querySelectorAll('[data-testid="buy-card"] a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/login?redirect=${encodeURIComponent(back)}`]);
    expect(host.textContent).not.toContain('No coin matches');
    if (search.includes('sell')) expect(host.querySelector('[data-testid="buy-card"]')!.textContent).not.toContain('Sign in to buy');
  });

  // Catches: the spot desk, where Markets sends a visitor for a limit-only coin, saying that an open market does not exist (#16477); the desk reads our own list until a sign-in, which no type shows.
  it('the spot desk asks for a sign-in on a market the venue lists, and only there', async () => {
    snapshots.set('desk-markets', { status: 'empty' });
    await render('', [], TradeDeskScreen, { pair: 'PURR-USDC' });
    expect(host.textContent).toContain('Sign in to trade');
    expect(host.querySelector('a[href^="/login?redirect="]')).not.toBeNull();
    await render('', [], TradeDeskScreen, { pair: 'NOPE-USDC' });
    expect(host.textContent).toContain('We couldn’t find that market');
  });

  // Catches: Convert telling someone who never signed in that their session ended, or that nothing converts (#16477); both sentences are valid copy, so only the visitor's own screen shows the fault.
  it.each(['', '?from=USDC&to=PURR'])('Convert%s asks for a sign-in and names no ended session', async (search) => {
    await render(search, [], TradeConvertScreen);
    expect(host.querySelector('[data-testid="cvt-card"]')!.textContent).toContain('Sign in to convert');
    const links = [...host.querySelectorAll('a[href^="/login?redirect="]')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/login?redirect=${encodeURIComponent('/trade/convert?from=USDC&to=PURR')}`]);
    expect(host.textContent).not.toMatch(/session ended|Nothing to convert|can’t be converted|Desk pair/);
  });
});

describe('/trade/buy on the venue (the beta)', () => {
  // Catches: a link for an unavailable asset silently pricing the first coin in the list.
  it.each(['buy', 'sell'])('keeps an unavailable %s request off the first listed coin', async (side) => {
    await render('?asset=SOL&side=' + side);
    expect(sheet().textContent).toContain('SOL');
    expect(sheet().textContent).toContain('Trading pair unavailable');
    expect(sheet().querySelector('[data-testid="coin-row"]')).toBeNull();
    expect(sheet().querySelector('a[href="/trade"]')).not.toBeNull();
  });

  // Catches: a typed budget being presented as a final price before a fee is quoted.
  // Catches: switching sides drops the chosen coin from the address, reopening a different ticket after refresh.
  it('keeps the entered amount apart from a fee-inclusive quote, and keeps the requested coin on Buy and Sell with no order size in the URL', async () => {
    const saved = window.location.href;
    try {
      await render('?asset=PURR');
      await act(async () => type('20'));
      const text = sheet().textContent;
      expect(text).toContain('Available on spot');
      expect(text).toContain('Order amount');
      expect(text).toContain('Awaiting quote');
      expect(text).not.toContain('What this will cost');
      await act(async () => button('Sell')!.click());
      expect(new URLSearchParams(window.location.search).get('asset')).toBe('PURR');
      expect(new URLSearchParams(window.location.search).get('side')).toBe('sell');
      expect(window.location.search).not.toContain('20');
      expect(sheet().querySelector('[data-testid="coin-row"]')?.textContent).toContain('PURR');
    } finally {
      window.history.replaceState(null, '', saved);
    }
  });

  // Catches: the Trade sheet drawn as a page with no close key, opening on PURR while Bitcoin is listed, with the wallet and session blocks on its face; a screen's layout and its first coin are run-time choices no type or schema sees.
  it('is one sheet with a close key, opens on Bitcoin, and keeps the wallet and session one tap away', async () => {
    await render();
    expect(sheet()).not.toBeNull();
    expect(sheet().querySelector('[aria-label="Close dialog"]')).not.toBeNull();
    const tabs = [...sheet().querySelectorAll('.app-seg button')].map((b) => b.textContent?.trim());
    expect(tabs).toEqual(['Buy', 'Sell', 'Convert']);
    expect(sheet().querySelector('[data-testid="coin-row"]')?.textContent).toContain('BTC');
    expect(host.textContent).not.toContain('Your wallet');
    expect(host.textContent).not.toContain('Trading session');
    const press = (found: Element | null | undefined) => act(async () => (found as HTMLElement).click());
    await press(sheet().querySelector('[data-testid="pay-row"] button') ?? sheet().querySelector('button[data-testid="pay-row"]'));
    await press([...sheet().querySelectorAll('button')].find((b) => b.textContent?.includes('Wallet and trading session')));
    expect(sheet().textContent).toContain('Trading session');
  });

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
  it('a move left at its review moves nothing', async () => {
    world.balances = [balance('USDC', '5'), balance('USDC-PERP', '20')];
    world.move.mockReset();
    await render();
    await act(async () => type('18'));
    await act(async () => button('Move 13.00 USDC')!.click());
    await act(async () => button('Cancel')!.click());
    expect(button('Confirm move')).toBeNull();
    expect(button('Move 13.00 USDC')).not.toBeNull();
    expect(world.move).not.toHaveBeenCalled();
  });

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
  it('the phone asks first too, and moves once', async () => {
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
    try {
      world.balances = [balance('USDC', '0'), balance('USDC-PERP', '25')];
      world.move.mockReset().mockResolvedValue({ kind: 'outcome', outcome: { accepted: true } });
      await render();
      await act(async () => button('Move 25.00 USDC')!.click());
      expect(world.move).not.toHaveBeenCalled();
      expect(sheet().textContent).toContain('From futures to spot · 0.00 USDC stays in futures');
      await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
      await act(async () => {
        button('Confirm move')!.click();
        button('Confirm move')!.click();
      });
      expect(world.move).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Catches: an error before anything is typed, in place of where the customer's USDC is and what moves it.
  it('says the USDC is on the futures side before an amount is typed, with no error', async () => {
    world.balances = [balance('USDC', '0'), balance('USDC-PERP', '25')];
    await render();
    expect(sheet().textContent).toContain('Your 25.00 USDC is in your futures balance. Move it to buy.');
    expect(sheet().textContent).not.toContain('Not enough');
    expect(button('Move 25.00 USDC')).not.toBeNull();
    await act(async () => type('30'));
    expect(sheet().textContent).toContain('Not enough USDC. You have 0.00 available.');
    world.balances = [balance('USDC', '0')];
    await render();
    await act(async () => type(''));
    expect(sheet().textContent).not.toMatch(/Not enough|futures balance/);
  });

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
  it('opens session setup directly from a blocked buy review without accepting the quote', async () => {
    session.required = true;
    const accepts: string[] = [];
    rest.fn = async (path: unknown, _schema: unknown, options: unknown) => {
      if (path === '/venue/convert/quote') return { ok: true, data: quote((options as { body: { quoteKey: string } }).body.quoteKey) };
      if (path === '/venue/convert/accept') accepts.push(path);
      return new Promise(() => undefined);
    };
    await render();
    await act(async () => type('20'));
    await act(async () => button('Review buy')!.click());
    expect(sheet().querySelector('[data-testid="dlg-error"]')?.textContent).toContain('Start a session first.');
    expect(button('Confirm buy')).toBeNull();
    await act(async () => button('Wallet and trading session')!.click());
    expect(sheet().querySelector('[data-testid="trade-wallet"]')).not.toBeNull();
    expect(accepts).toEqual([]);
  });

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

  // Catches: a buy the venue refuses at accept still showing a receipt, or accepting a quote other than the one reviewed; the accept's failure branch runs only against a venue answer, which types do not model.
  it('prices a buy from USDC, shows its price protection at review, and says so when the venue refuses the accept', async () => {
    const asked: Array<{ path: string; body: Record<string, string> }> = [];
    rest.fn = async (path: unknown, _schema: unknown, options: unknown) => {
      const body = (options as { body?: Record<string, string> } | undefined)?.body ?? {};
      asked.push({ path: String(path), body });
      if (path === '/venue/convert/quote') return { ok: true, data: quote(body.quoteKey!) };
      if (path === '/venue/convert/accept') return { ok: false, reason: 'refused', message: 'TEST venue refused' };
      return new Promise(() => undefined);
    };
    await render();
    await act(async () => type('20'));
    await act(async () => {
      const review = button('Review buy')!;
      review.click();
      review.click();
    });
    expect(asked.filter((a) => a.path === '/venue/convert/quote')).toHaveLength(1);
    const priced = asked.find((a) => a.path === '/venue/convert/quote')!;
    expect(priced.body).toMatchObject({ owner: OWNER, from: 'USDC', to: 'BTC', amount: '20' });
    expect(sheet().textContent).toContain('Review your buy');
    const review = () => sheet().querySelector('[data-testid="cvt-review"]') as HTMLElement;
    expect(review().querySelector('[data-testid="review-pay"]')?.textContent).toBe('19.98 USDC');
    expect(review().textContent).toContain('Maximum order value');
    expect(review().querySelector('[data-testid="review-rounding"]')?.textContent).toContain('increments of 0.01 BTC');
    expect(review().querySelector('[data-testid="review-rounding"]')?.textContent).toContain('rounds down to 19.9 BTC');
    expect(review().querySelector('[data-testid="review-rounding"]')?.textContent).toContain('0.02 USDC of your 20.00 USDC');
    expect(review().querySelector('[data-testid="review-protection"]')?.textContent).toContain('We won’t buy above 1.012');
    expect(review().querySelector('[data-testid="review-get"]')?.textContent).toContain('19.92 BTC');
    await act(async () => button('Confirm buy')!.click());
    expect(asked.filter((a) => a.path === '/venue/convert/accept').map((a) => a.body.quoteId)).toEqual([priced.body.quoteKey]);
    expect(review().querySelector('[data-testid="dlg-error"]')?.textContent).toContain('TEST venue refused');
    expect(host.querySelector('[data-testid="cvt-receipt"]')).toBeNull();
  });
});
