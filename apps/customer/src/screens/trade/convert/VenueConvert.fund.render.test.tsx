// @vitest-environment happy-dom
/**
 * Convert on the person's own trading account, opened with none of the From coin there: one line says how to move money
 * to it, and its button opens the deposit. The pair, balances and owner are TEST fixtures; the venue reads are stubs.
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
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ userId: 'u-test', api: {} }) }));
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

async function open() {
  await act(async () => root.render(<VenueConvertRoom mode={mode} asked={{ from: null, to: null }} />));
}
const fundLine = () => host.querySelector('[data-testid="cvt-fund"]');

describe('Convert with nothing on the trading account', () => {
  it('says how to move USDC to the trading account, and its button opens the deposit', async () => {
    world.balances = [];
    await open();
    expect(host.querySelector('[data-testid="cvt-available"]')?.textContent).toBe('Available on your trading account: 0 USDC');
    expect(fundLine()?.querySelector('p')?.textContent).toBe(
      'Your trading account holds no USDC. Move USDC to it from your wallet to convert.',
    );
    const button = fundLine()!.querySelector('button')!;
    expect(button.textContent).toBe('Deposit USDC');
    expect(host.querySelector('[data-testid="venue-deposit"]')).toBeNull();
    await act(async () => button.click());
    expect(host.querySelector('[data-testid="venue-deposit"]')).not.toBeNull();
  });

  it('shows no funding line once the trading account holds USDC', async () => {
    world.balances = [{ asset: 'USDC', free: '100' }];
    await open();
    expect(host.querySelector('[data-testid="cvt-available"]')?.textContent).toBe('Available on your trading account: 100 USDC');
    expect(fundLine()).toBeNull();
  });
});
