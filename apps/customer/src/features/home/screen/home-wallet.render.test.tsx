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

const positions = vi.fn();
const accounts = vi.fn();
vi.mock('../../protocol', async (original) => ({
  usePolled: (await original<typeof import('../../protocol')>()).usePolled,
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
  venueApi: () => ({ positions }),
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
vi.mock('../../session', () => ({ useSession: () => ({ api: { call: accounts }, userId: 'u-test' }) }));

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
  accounts.mockReset().mockResolvedValue({ ok: true, data: { connections: [], wallet: { address: 'tester' } } });
  positions.mockReset().mockImplementation(() => new Promise(() => {}));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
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

  // Catches: HomeRail PositionsPreview reusing live <Skel aria-busy="true"> so a settled empty Home preview reports permanent busy/Reading;
  // types allow Skel with or without still.
  it('HomeRail PositionsPreview renders a still non-busy preview while honest OpenPositions loading stays aria-busy', async () => {
    const { OpenPositions, PositionsPreview } = await import('./HomeRail');
    act(() => root.render(<PositionsPreview />));
    const preview = host.querySelector('[data-testid="home-open"]');
    expect(preview?.querySelector('.app-preview')).not.toBeNull();
    expect(preview?.querySelector('.app-skel--still')).not.toBeNull();
    expect(preview?.querySelector('[aria-busy="true"]')).toBeNull();
    expect(preview?.textContent).not.toMatch(/\bReading\b/);

    act(() => root.render(<OpenPositions hidden={false} />));
    expect(host.querySelector('[data-testid="home-open"] [aria-busy="true"]')).not.toBeNull();
  });

  // Catches: a desk trade in another tab leaving Home frozen on the first answer until a reload.
  it('follows a position opened and closed elsewhere and drops stale values when a read fails', async () => {
    const { OpenPositions } = await import('./HomeRail');
    vi.useFakeTimers({ now: 0 });
    const empty = { ok: true, data: { value: [] } };
    const live = {
      ok: true,
      data: {
        value: [
          {
            symbol: 'ETH-PERP',
            side: 'long',
            size: '0.01',
            leverageBps: 10000,
            entryPrice: '1511.6',
            markPrice: '1510.3',
            unrealisedPnl: '-0.013',
          },
        ],
      },
    };
    positions
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(live)
      .mockResolvedValueOnce({ ok: false, reason: 'refused', message: 'TEST offline' })
      .mockResolvedValueOnce(live)
      .mockResolvedValue(empty);
    const panel = () => host.querySelector('[data-testid="home-open"]')!.textContent;
    const next = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
    await act(async () => root.render(<OpenPositions hidden={false} />));
    expect(panel()).toContain('Nothing open yet');
    await next();
    expect(panel()).toContain('ETH-PERP');
    await next();
    expect(panel()).toContain('Positions unavailable');
    expect(panel()).not.toContain('ETH-PERP');
    await next();
    expect(panel()).toContain('ETH-PERP');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await next();
    expect(positions).toHaveBeenCalledTimes(4);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(panel()).toContain('Nothing open yet');
    expect(panel()).not.toContain('ETH-PERP');
    expect(accounts).toHaveBeenCalledTimes(2);
  });
});
