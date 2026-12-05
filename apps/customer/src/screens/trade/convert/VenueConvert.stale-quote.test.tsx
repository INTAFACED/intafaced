// @vitest-environment happy-dom
/**
 * Convert: a price asked for one amount is never offered for review once the amount was changed while it was asked.
 * The pair, balances and owner are TEST fixtures; the venue reads are stubs.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../../features/trade/venue-api';
import type { VenueMode } from '../../../features/trade/use-venue-mode';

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

vi.mock('../../../features/protocol/wallet/use-polled', () => ({
  usePolled: (_load: unknown, key: string) => ({
    data: key === 'cvt-venue-pairs' ? PAIRS : { conversions: [] },
    failure: null,
    reload: () => undefined,
  }),
}));
const rest = vi.hoisted(() => {
  const fn: (...args: unknown[]) => Promise<unknown> = async () => undefined;
  return { fn };
});
vi.mock('../../../features/session/session', () => ({
  useSession: () => ({ userId: 'u-test', api: { rest: (...args: unknown[]) => rest.fn(...args) } }),
}));
vi.mock('../../../features/protocol/wallet/WalletProvider', () => ({
  useWallet: () => ({ status: 'connected', address: OWNER, chainId: null, guard: null, sign: vi.fn() }),
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => null,
    useOwner: () => OWNER,
    useDeskSigning: () => null,
    useVenueApi: () => ({}),
    useVenueAccount: () => ({ balances: { data: { value: world.balances } } }),
  };
});
vi.mock('../../../features/trade/venue/VenueSession', () => ({
  VenueSessionPanel: () => null,
  useDeskSession: () => ({ signing: null }),
}));
vi.mock('../futures/VenueProtect', () => ({ useExitSigner: () => null }));
vi.mock('../desk/VenueAccountPanel', () => ({ DepositDialog: () => <div data-testid="venue-deposit" /> }));

const { VenueConvertRoom } = await import('./VenueConvert');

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
  const now = Date.now();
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

function type(value: string) {
  const input = host.querySelector('input[aria-label="Amount to convert"]') as HTMLInputElement;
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
    await act(async () => root.render(<VenueConvertRoom mode={mode} asked={{ from: null, to: null }} />));
    await act(async () => type('500'));
    expect((host.querySelector('input[aria-label="Amount to convert"]') as HTMLInputElement).value).toBe('500');
    await act(async () => button('Get a price')!.click());
    expect(asked.map((a) => a.amount)).toEqual(['500']);
    // The customer changes their mind while the price is on its way.
    await act(async () => type('20'));
    expect((host.querySelector('input[aria-label="Amount to convert"]') as HTMLInputElement).value).toBe('20');
    // The answer for 500 arrives.
    await act(async () => answer({ ok: true, data: quoteFor('500', asked[0]!.quoteKey) }));
    const shownQuote = host.querySelector('[data-testid="cvt-quote"]');
    // Today: the 500 USDC quote is shown under a 20 USDC amount, with a Review button that accepts it.
    expect(shownQuote?.querySelector('[data-line="max-cost"]')?.textContent ?? null).toBeNull();
    expect(button('Review')).toBeNull();
  });
});
