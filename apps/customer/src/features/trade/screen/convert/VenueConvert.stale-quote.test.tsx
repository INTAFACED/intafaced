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
const LOADING_SNAPSHOT = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING_SNAPSHOT })) as Poller['source'],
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
const world = vi.hoisted(() => ({ balances: [] as Array<{ asset: string; free: string }> }));
const PAIRS = {
  venueId: 'test-hl',
  test: true,
  cash: [],
  cashReason: 'TEST: no partner',
  paused: false,
  assets: ['PURR', 'USDC'],
  restricted: [],
  pairs: [
    {
      symbol: 'PURR-USDC',
      base: 'PURR',
      quote: 'USDC',
      maxPerConvert: null,
      minOrderNotional: '10',
      lotSize: '0.01',
      tickSize: '0.0001',
    },
  ],
};

const rest = {
  fn: (async () => undefined) as (...args: unknown[]) => Promise<unknown>,
};
vi.mock('../futures/VenueProtect', () => ({ useExitSigner: () => null }));
vi.mock('../desk/VenueAccountPanel', () => ({ DepositDialog: () => <div data-testid="venue-deposit" /> }));

const { default: ConvertScreen } = await import('./index');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const status = {
  enabled: true,
  available: true,
  test: true,
  deposit: null,
  venue: { id: 'test-hl', displayName: 'TEST venue' },
} as Partial<VenueUp> as VenueUp;

const quoteFor = (spend: string, quoteKey: string) => {
  const now = TEST_NOW_MS;
  return {
    quoteId: quoteKey,
    venueId: 'test-hl',
    test: true,
    owner: OWNER,
    market: 'PURR-USDC',
    side: 'buy',
    from: 'USDC',
    to: 'PURR',
    spend,
    size: '100',
    maxCost: spend,
    bestPrice: { price: '1', asOf: new Date(now).toISOString() },
    limitPrice: '1.01',
    slippageBps: 100,
    builderFee: { kind: 'none', reason: 'buy' },
    venueFee: { known: false },
    fill: { known: false },
    held: false,
    freshUntil: new Date(now + 15_000).toISOString(),
    createdAt: new Date(now).toISOString(),
    cashLeg: null,
  };
};

const amountBox = () => host.querySelector('[data-testid="cvt-card"] .app-tradesheet__entry input') as HTMLInputElement;
function type(value: string) {
  const input = amountBox();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const button = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === words) ?? null;

describe('Convert: the amount is edited while its price is asked', () => {
  it('does not offer a quote priced for 500 USDC once the amount reads 20 USDC', async () => {
    world.balances = [{ asset: 'USDC', free: '1000' }];
    let answer: (value: unknown) => void = () => undefined;
    const asked: Array<{ amount: string; quoteKey: string }> = [];
    rest.fn = (path: unknown, _schema: unknown, options: unknown) => {
      if (path === '/venue/convert/quote') {
        const body = (options as { body: { amount: string; quoteKey: string } }).body;
        asked.push(body);
        return new Promise((resolve) => {
          answer = resolve;
        });
      }
      return new Promise(() => undefined);
    };
    await act(async () =>
      root.render(
        <TestPolledProvider
          value={(_load, key) => ({
            data: (ACCOUNT_WIDE.test(key) || key.startsWith('account-mode:')
              ? null
              : key.endsWith('venue-pairs')
                ? PAIRS
                : key.startsWith('trade-sheet-price:')
                  ? { value: { symbol: 'PURR-USDC', bid: '0.99', ask: '1' }, slippageCapBps: { known: true, value: '100' } }
                  : { conversions: [], orders: [] }) as never,
            failure: null,
            reload: () => undefined,
          })}
        >
          <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: null, guard: null, wallets: [], sign: vi.fn() }}>
            <TestVenueProvider
              owner={OWNER}
              api={{}}
              actions={{ run: vi.fn(), resend: vi.fn() }}
              account={{
                balances: { data: { value: world.balances }, failure: null, reload: () => undefined },
                openOrders: { data: { value: [] }, failure: null, reload: () => undefined },
              }}
            >
              <TestSessionProvider
                value={{
                  userId: 'u-test',
                  api: {
                    rest: (path: unknown, ...args: unknown[]) =>
                      path === '/venue/status' ? Promise.resolve({ ok: true, data: status }) : rest.fn(path, ...args),
                  },
                }}
              >
                <ConvertScreen path="/trade/convert" search="" params={{}} />
              </TestSessionProvider>
            </TestVenueProvider>
          </TestWalletProvider>
        </TestPolledProvider>,
      ),
    );
    await act(async () => type('500'));
    expect(amountBox().value).toBe('500');
    await act(async () => button('Preview conversion')!.click());
    expect(asked.map((a) => a.amount)).toEqual(['500']);
    await act(async () => type('20'));
    expect(amountBox().value).toBe('20');
    await act(async () => answer({ ok: true, data: quoteFor('500', asked[0]!.quoteKey) }));
    expect(host.querySelector('[data-testid="cvt-quote"]')?.getAttribute('data-quote-id') ?? null).toBeNull();
    expect(host.querySelector('[data-testid="cvt-review"]')).toBeNull();
    await act(async () => button('Preview conversion')!.click());
    expect(asked.map((a) => a.amount)).toEqual(['500', '20']);
  });
});
