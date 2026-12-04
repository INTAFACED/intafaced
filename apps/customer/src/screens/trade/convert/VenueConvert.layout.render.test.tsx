// @vitest-environment happy-dom
/**
 * Convert on the person's own trading account puts its form first (#13337): the card, then the wallet and the trading
 * session, so on a phone the form is in the first view; the page may place the wallet and session in its side column.
 * The From and To rows are one grid's rows, so they line up. The pair, balances and owner are TEST fixtures; the venue
 * reads are stubs.
 */
import { act, type ReactNode } from 'react';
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
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ userId: 'u-test', api: {} }) }));
vi.mock('../../../features/protocol/wallet/WalletProvider', () => ({
  useWallet: () => ({ status: 'connected', address: OWNER, chainId: null, guard: null, sign: vi.fn() }),
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <section data-testid="venue-wallet" />,
    useOwner: () => OWNER,
    useDeskSigning: () => null,
    useVenueApi: () => ({}),
    useVenueAccount: () => ({ balances: { data: { value: world.balances } } }),
  };
});
vi.mock('../../../features/trade/venue/VenueSession', () => ({
  VenueSessionPanel: () => <section data-testid="venue-session" />,
  useDeskSession: () => ({ signing: null }),
}));
vi.mock('../futures/VenueProtect', () => ({ useExitSigner: () => null }));
vi.mock('../desk/VenueAccountPanel', () => ({ DepositDialog: () => <div data-testid="venue-deposit" /> }));

const { VenueConvertRoom } = await import('./VenueConvert');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  world.balances = [{ asset: 'USDC', free: '100' }];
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
const asked = { from: null, to: null };
const find = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const before = (a: Element | null, b: Element | null) => Boolean(a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('Convert puts its form first', () => {
  it('draws the card before the wallet and the trading session', async () => {
    await act(async () => root.render(<VenueConvertRoom mode={mode} asked={asked} />));
    expect(find('cvt-card')).not.toBeNull();
    expect(before(find('cvt-card'), find('venue-wallet'))).toBe(true);
    expect(before(find('cvt-card'), find('venue-session'))).toBe(true);
  });

  it('hands the page the form and, apart from it, the wallet and the trading session', async () => {
    await act(async () =>
      root.render(
        <VenueConvertRoom
          mode={mode}
          asked={asked}
          layout={({ form, side }: { form: ReactNode; side: ReactNode }) => (
            <>
              <div data-testid="page-form">{form}</div>
              <aside data-testid="page-side">{side}</aside>
            </>
          )}
        />,
      ),
    );
    const form = find('page-form')!;
    const side = find('page-side')!;
    expect(form.querySelector('[data-testid="cvt-card"]')).not.toBeNull();
    expect(form.querySelector('[data-testid="cvt-recent"]')).not.toBeNull();
    expect(form.querySelector('[data-testid="venue-wallet"]')).toBeNull();
    expect(side.querySelector('[data-testid="venue-wallet"]')).not.toBeNull();
    expect(side.querySelector('[data-testid="venue-session"]')).not.toBeNull();
    expect(side.querySelector('[data-testid="cvt-card"]')).toBeNull();
  });

  it('draws From and To as rows of one ticket grid', async () => {
    await act(async () => root.render(<VenueConvertRoom mode={mode} asked={asked} />));
    expect(find('cvt-card')!.classList.contains('cvt-ticket')).toBe(true);
    expect(find('from-field')!.classList.contains('cvt-row')).toBe(true);
    expect(find('to-field')!.classList.contains('cvt-row')).toBe(true);
  });
});
