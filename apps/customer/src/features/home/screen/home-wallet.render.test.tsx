// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../trade';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const own = { info: { uuid: 'own', name: 'INTAFACED wallet', icon: '', rdns: 'com.intafaced.wallet' }, provider: {} };
const wallet = {
  status: 'disconnected' as string,
  wallets: [] as (typeof own)[],
  problem: null as string | null,
  connect: vi.fn(async () => {}),
};
const scopes: string[] = [];

vi.mock('../../protocol', () => ({
  APP_CHAIN_ID: 421614,
  EMBEDDED_WALLET_RDNS: 'com.intafaced.wallet',
  networkLabel: () => ({ name: 'TEST network' }),
  useWallet: () => wallet,
  WalletProvider: ({ scope, children }: { scope: string; children: ReactNode }) => {
    scopes.push(scope);
    return <>{children}</>;
  },
}));
vi.mock('../../trade', async () => ({
  useOwnMadeWalletConnectedOnEveryDevice: (await import('../../trade/venue/own-wallet')).useOwnMadeWalletConnectedOnEveryDevice,
  useTradingAddress: () => null,
  useVenueMode: () => ({ mode: 'off' }),
  WalletBar: () => null,
}));
vi.mock('../../money', () => ({
  usePartnerStanding: () => ({ partner: { state: 'none' } }),
  useStanding: () => null,
  StandingTotal: () => null,
  standingCopy: { useCopy: () => ({ t: (key: string) => key }) },
}));
vi.mock('../../../shared/preferences', () => ({ usePreferences: () => ({ displayCurrency: 'USD' }) }));
vi.mock('../../../shared/lazy-room', () => ({ lazyRoom: () => () => null }));

let host: HTMLDivElement;
let root: Root;
const status = { available: true, chainId: 421614, test: true, venue: { displayName: 'TEST venue' } } as unknown as VenueUp;

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  scopes.length = 0;
  wallet.status = 'disconnected';
  wallet.wallets = [];
  wallet.problem = null;
  wallet.connect.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Home and the Trade desk agree on the wallet (#15535)', () => {
  it('Home connects the person’s own made wallet, as the desk does, so both show the same connected address', async () => {
    const { StandingScope } = await import('./HomeStanding');
    wallet.wallets = [own];
    act(() => root.render(<StandingScope status={status}>{null}</StandingScope>));
    expect(scopes).toContain('home');
    expect(wallet.connect).toHaveBeenCalledTimes(1);
    expect(wallet.connect).toHaveBeenCalledWith(own);
  });

  it('leaves Home disconnected once the person disconnected it in this tab, as the desk does', async () => {
    sessionStorage.setItem('if.desk.own-wallet-tried', '1');
    const { StandingScope } = await import('./HomeStanding');
    wallet.wallets = [own];
    act(() => root.render(<StandingScope status={status}>{null}</StandingScope>));
    expect(wallet.connect).not.toHaveBeenCalled();
  });
});
