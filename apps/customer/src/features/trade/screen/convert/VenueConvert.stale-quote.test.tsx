// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../venue-api';
import type { VenueMode } from '../../use-venue-mode';
import { TestSessionProvider } from '../../../session';
import { TestWalletProvider } from '../../../protocol';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const OWNER = '0x1111111111111111111111111111111111111111';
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

vi.mock('../../../protocol/wallet/use-polled', () => ({
  usePolled: (_load: unknown, key: string) => ({
    data: key.endsWith('venue-pairs')
      ? PAIRS
      : key.startsWith('trade-sheet-price:')
        ? { value: { symbol: 'PURR-USDC', bid: '0.99', ask: '1' }, slippageCapBps: { known: true, value: '100' } }
        : { conversions: [], orders: [] },
    failure: null,
    reload: () => undefined,
  }),
}));
const rest = vi.hoisted(() => {
  const fn: (...args: unknown[]) => Promise<unknown> = async () => undefined;
  return { fn };
});
vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => null,
    useOwner: () => OWNER,
    useTradingAddress: () => OWNER,
    useOwnMadeWalletConnectedOnEveryDevice: () => undefined,
    useWhenConnected: () => (send: () => unknown) => send(),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useDeskSigning: () => null,
    useVenueApi: () => ({}),
    useVenueAccount: () => ({
      balances: { data: { value: world.balances }, failure: null, reload: () => undefined },
      openOrders: { data: { value: [] }, failure: null, reload: () => undefined },
      reload: () => undefined,
    }),
  };
});
vi.mock('../../use-venue-mode', () => ({ useVenueMode: () => mode }));
vi.mock('../../account/AccountMode', async (original) => ({
  ...(await original<typeof import('../../account/AccountMode')>()),
  useAccountMode: () => ({ state: 'reading' }),
}));
vi.mock('../../../../data', async (original) => ({
  ...(await original<typeof import('../../../../data')>()),
  useVenueTickers: () => ({ status: 'loading' }),
}));
vi.mock('../../venue/VenueSession', () => ({
  VenueSessionPanel: () => null,
  useDeskSession: () => ({ signing: null }),
}));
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

const status = { available: true, test: true, deposit: null } as Partial<VenueUp> as VenueUp;
const mode: Extract<VenueMode, { mode: 'on' }> = { mode: 'on', status, reload: () => undefined };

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

const amountBox = () => host.querySelector('dialog .app-tradesheet__entry input') as HTMLInputElement;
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
        <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: null, guard: null, wallets: [], sign: vi.fn() }}>
          <TestSessionProvider value={{ userId: 'u-test', api: { rest: (...args: unknown[]) => rest.fn(...args) } }}>
            <ConvertScreen path="/trade/convert" search="" params={{}} />
          </TestSessionProvider>
        </TestWalletProvider>,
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
