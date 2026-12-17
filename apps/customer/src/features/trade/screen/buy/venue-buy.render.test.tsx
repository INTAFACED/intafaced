// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../venue-api';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { TestPolledProvider, TestWalletProvider } from '../../../protocol';
import { TestVenueProvider } from '../../venue/venue.testkit';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
const TICKER_SNAPSHOT = {
  status: 'ready' as const,
  data: { value: { 'BTC/USDC': { last: '1', changePct: '0.02' } } },
  asOf: TEST_NOW_MS,
};
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => TICKER_SNAPSHOT })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
  setDefaultPoller(null);
});

const OWNER = '0x1111111111111111111111111111111111111111';
const world = vi.hoisted(() => ({
  balances: [] as Array<{ asset: string; free: string; locked: string; total: string }>,
  venue: 'on' as 'on' | 'off',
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
vi.mock('../futures/VenueProtect', () => ({ useExitSigner: () => () => ({ signer: undefined }) }));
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
  world.venue = 'on';
  world.balances = [{ asset: 'USDC', free: '25', locked: '0', total: '25' }];
  rest.fn = () => new Promise(() => undefined);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const sheet = () => host.querySelector('dialog') as HTMLElement;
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
const render = () =>
  act(async () =>
    root.render(
      <TestPolledProvider
        value={(_load, key) => ({
          data: (key.startsWith('account-mode:')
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
                      : { conversions: [] }) as never,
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
                userId: 'u-test',
                session: { userId: 'u-test' },
                api: {
                  rest: (path: unknown, ...args: unknown[]) =>
                    path === '/venue/status'
                      ? Promise.resolve({ ok: true, data: world.venue === 'on' ? VENUE_STATUS : { enabled: false } })
                      : rest.fn(path, ...args),
                  call: () => new Promise(() => undefined),
                },
              }}
            >
              <TradeBuyScreen search="" path="/trade/buy" params={{}} />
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
  maxCost: '20',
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
    expect(world.move.mock.calls.map((call) => call[0])).toMatchObject([
      { kind: 'spot_perps_transfer', direction: 'perps_to_spot', asset: 'USDC', amount: '13' },
    ]);
    world.balances = [balance('USDC', '0')];
    await render();
    expect(button('Deposit USDC')).not.toBeNull();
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
    await act(async () => button('Review buy')!.click());
    const priced = asked.find((a) => a.path === '/venue/convert/quote')!;
    expect(priced.body).toMatchObject({ owner: OWNER, from: 'USDC', to: 'BTC', amount: '20' });
    expect(sheet().textContent).toContain('Review your buy');
    const review = () => sheet().querySelector('[data-testid="cvt-review"]') as HTMLElement;
    expect(review().querySelector('[data-testid="review-protection"]')?.textContent).toContain('We won’t buy above 1.012');
    expect(review().querySelector('[data-testid="review-get"]')?.textContent).toContain('19.92 BTC');
    await act(async () => button('Confirm buy')!.click());
    expect(asked.filter((a) => a.path === '/venue/convert/accept').map((a) => a.body.quoteId)).toEqual([priced.body.quoteKey]);
    expect(review().querySelector('[data-testid="dlg-error"]')?.textContent).toContain('TEST venue refused');
    expect(host.querySelector('[data-testid="cvt-receipt"]')).toBeNull();
  });
});
