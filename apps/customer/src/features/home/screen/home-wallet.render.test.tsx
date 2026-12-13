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
vi.mock('../../trade', async (original) => ({
  useOwnMadeWalletConnectedOnEveryDevice: (await original<typeof import('../../trade')>()).useOwnMadeWalletConnectedOnEveryDevice,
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
vi.mock('../../session', () => ({ useSession: () => ({ api: {}, userId: 'u-test' }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' } }) }));

let host: HTMLDivElement;
let root: Root;
const status: Pick<VenueUp, 'chainId' | 'test'> = { chainId: 421614, test: true };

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
  // Catches: Home's wallet scope rendered without the desk's own-wallet connect, so Home asks to connect a wallet the desk shows connected; each WalletProvider holds its own state, and no type or lint ties Home's scope to the desk's.
  it('Home connects the person’s own made wallet, as the desk does, so both show the same connected address', async () => {
    const { StandingScope } = await import('./HomeStanding');
    wallet.wallets = [own];
    act(() => root.render(<StandingScope status={status as VenueUp}>{null}</StandingScope>));
    expect(scopes).toContain('home');
    expect(wallet.connect).toHaveBeenCalledTimes(1);
    expect(wallet.connect).toHaveBeenCalledWith(own);
  });
});
