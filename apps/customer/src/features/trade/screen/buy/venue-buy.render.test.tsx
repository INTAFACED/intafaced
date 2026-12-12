// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../venue-api';

// /trade/buy on a venue stack (the beta, issue #15266): the drawn Trade sheet over the person's own trading account, not
// a list of links to the spot desk. A buy is one venue conversion from USDC: priced, reviewed with its price protection,
// then accepted; a refusal at any step says so in the sheet and nothing else happens.
const OWNER = '0x1111111111111111111111111111111111111111';
const world = vi.hoisted(() => ({
  balances: [] as Array<{ asset: string; free: string; locked: string; total: string }>,
  venue: 'on' as 'on' | 'off',
}));
const PAIRS = {
  venueId: 'test-hl',
  test: true,
  cash: [],
  cashReason: null,
  paused: false,
  assets: ['PURR', 'USDC'],
  restricted: [],
  pairs: [
    { symbol: 'PURR/USDC', base: 'PURR', quote: 'USDC', maxPerConvert: null, minOrderNotional: '10', lotSize: '0.01', tickSize: '0.0001' },
  ],
};

vi.mock('../../../protocol/wallet/use-polled', () => ({
  usePolled: (_load: unknown, key: string) => ({
    data:
      key === 'buy-venue-pairs'
        ? PAIRS
        : key.startsWith('buy-venue-price:')
          ? { value: { symbol: 'PURR/USDC', bid: '0.999', ask: '1.002' } }
          : key.startsWith('buy-venue-balances:')
            ? { value: world.balances }
            : key.startsWith('buy-venue-orders:')
              ? { value: [] }
              : { conversions: [] },
    failure: null,
    reload: () => undefined,
  }),
}));
const rest = vi.hoisted(() => {
  const fn: (...args: unknown[]) => Promise<unknown> = async () => undefined;
  return { fn };
});
vi.mock('../../../session/session', () => ({
  useSession: () => ({ userId: 'u-test', session: { userId: 'u-test' }, api: { rest: (...args: unknown[]) => rest.fn(...args) } }),
}));
vi.mock('../../../protocol/wallet/WalletProvider', () => ({
  useWallet: () => ({ status: 'connected', address: OWNER, chainId: null, guard: null, sign: vi.fn() }),
}));
vi.mock('../../use-venue-mode', () => ({
  useVenueMode: () =>
    world.venue === 'on'
      ? { mode: 'on', status: { available: true, test: true, deposit: null } as Partial<VenueUp> as VenueUp, reload: () => undefined }
      : { mode: 'off' },
}));
vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => null,
    useOwner: () => OWNER,
    useOwnMadeWalletConnectedOnEveryDevice: () => undefined,
    useDeskSigning: () => null,
    useVenueApi: () => ({}),
    useVenueAccount: () => ({ balances: { data: { value: world.balances } }, reload: () => undefined }),
  };
});
vi.mock('../../venue/VenueSession', () => ({
  VenueSessionPanel: () => null,
  useDeskSession: () => ({ signing: null }),
}));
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

const sheet = () => host.querySelector('[data-testid="buy-card"]') as HTMLElement;
const amountBox = () => sheet().querySelector('input') as HTMLInputElement;
function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(amountBox(), value);
  amountBox().dispatchEvent(new Event('input', { bubbles: true }));
}
const button = (words: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === words) ?? null;
const render = () => act(async () => root.render(<TradeBuyScreen search="" path="/trade/buy" params={{}} />));

const quote = (quoteKey: string) => ({
  quoteId: quoteKey,
  venueId: 'test-hl',
  test: true,
  owner: OWNER,
  market: 'PURR/USDC',
  side: 'buy',
  from: 'USDC',
  to: 'PURR',
  spend: '20',
  size: '19.9',
  maxCost: '20',
  bestPrice: { price: '1.002', asOf: new Date().toISOString() },
  limitPrice: '1.012',
  slippageBps: 100,
  builderFee: { kind: 'none', reason: 'buy' },
  venueFee: { known: true, asset: 'PURR', amount: '0.0199' },
  fill: { known: true, amount: '19.94', averagePrice: '1.003' },
  held: false,
  freshUntil: new Date(Date.now() + 15_000).toISOString(),
  createdAt: new Date().toISOString(),
  cashLeg: null,
});

describe('/trade/buy on the venue (the beta)', () => {
  it('is the Trade sheet over the trading account: Buy, Sell and Convert, the amount in USDC, the coin and what pays', async () => {
    await render();
    expect(host.textContent).not.toContain('Buy on the spot desk');
    const tabs = [...sheet().querySelectorAll('.app-seg button')].map((b) => b.textContent?.trim());
    expect(tabs).toEqual(['Buy', 'Sell', 'Convert']);
    expect(amountBox().getAttribute('aria-label') ?? sheet().querySelector('label')?.textContent).toContain('Amount in USDC');
    expect(sheet().querySelector('[data-testid="coin-row"]')?.textContent).toContain('PURR');
    expect(sheet().textContent).toContain('USDC balance');
    expect(sheet().querySelector('[data-testid="available"]')?.textContent).toContain('25');
    expect(button('Enter an amount')).not.toBeNull();
    expect(host.querySelector('[data-testid="buy-venue-account"]')?.textContent).toContain('Available to trade');
  });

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
    expect(priced.body).toMatchObject({ owner: OWNER, from: 'USDC', to: 'PURR', amount: '20' });
    const review = document.querySelector('[data-testid="cvt-review"]') as HTMLElement;
    expect(review.textContent).toContain('Review your buy');
    expect(review.querySelector('[data-testid="review-protection"]')?.textContent).toContain('We won’t buy above 1.012 USDC');
    expect(review.querySelector('[data-testid="review-get"]')?.textContent).toContain('19.94 PURR');
    await act(async () => button('Confirm buy')!.click());
    expect(asked.filter((a) => a.path === '/venue/convert/accept').map((a) => a.body.quoteId)).toEqual([priced.body.quoteKey]);
    expect(review.querySelector('[data-testid="dlg-error"]')?.textContent).toContain('TEST venue refused');
    expect(host.querySelector('[data-testid="receipt"]')).toBeNull();
  });

  it('refuses more than the trading account holds, in words, with no Review', async () => {
    await render();
    await act(async () => type('30'));
    expect(sheet().textContent).toContain('Not enough USDC. You have 25 available.');
    expect((button('Review buy') as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers Deposit USDC, not a review, when the trading account holds none', async () => {
    world.balances = [];
    await render();
    expect(sheet().textContent).toContain('Add USDC to buy');
    expect(button('Deposit USDC')).not.toBeNull();
    expect(button('Review buy')).toBeNull();
  });
});
