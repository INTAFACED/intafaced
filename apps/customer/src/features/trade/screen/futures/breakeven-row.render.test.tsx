// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldKey } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, breakeven } = vi.hoisted(() => ({
  ASOF: '2026-12-01T00:00:00Z',
  mockState: { markets: [], positions: [], live: null } as {
    markets: unknown[];
    positions: unknown[];
    live: HeldKey | null;
  },
  breakeven: vi.fn(),
}));
vi.mock('../../../protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../protocol')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));

vi.mock('../../risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
  useCoolDown: () => ({ status: 'empty' }),
  useTradeLimit: () => ({ status: 'empty' }),
}));
vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  const empty = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => '0x1111111111111111111111111111111111111111',
    useVenueAccount: () => ({
      balances: empty,
      positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
      openOrders: empty,
      fills: empty,
      reload: vi.fn(),
    }),
    useVenueActions: () => ({ run: vi.fn(), resend: vi.fn() }),
    useVenueApi: () => ({ breakeven }),
  };
});
vi.mock('../../venue/VenueSession', async (original) => {
  const real = await original<typeof import('../../venue/VenueSession')>();
  return {
    ...real,
    useDeskSession: (...args: Parameters<typeof real.useDeskSession>) => {
      const session = real.useDeskSession(...args);
      const live = mockState.live;
      return live ? { ...session, on: true, read: true, signing: { tradesSignedBy: 'session_key' as const, live } } : session;
    },
  };
});
vi.mock('../../../../data/venue-market-states', async (original) => ({
  ...(await original<typeof import('../../../../data/venue-market-states')>()),
  useVenueTickers: () => ({ status: 'empty' }),
}));
vi.mock('../../account/AccountMode', async (original) => ({
  ...(await original<typeof import('../../account/AccountMode')>()),
  ActionLimitWarning: () => null,
}));
vi.mock('../../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('../../../../data/venue-market-states', async (original) => ({
  ...(await original<typeof import('../../../../data/venue-market-states')>()),
  useVenueTickers: () => ({ status: 'empty' }),
}));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  closeSlippageBps: 50,
};

let host: HTMLDivElement;
let root: Root | null = null;
let first = '';
let second = '';

beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const held = recorded.positions[0]!;
  first = held.symbol;
  second = recorded.markets.find((m) => m.kind === 'perpetual' && m.symbol !== first)!.symbol;
  mockState.markets = recorded.markets;
  mockState.positions = [held, { ...held, symbol: second }];
  mockState.live = null;
  breakeven.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const row = (symbol: string) => host.querySelector<HTMLElement>(`[data-testid="venue-positions"] tr[data-symbol="${symbol}"]`)!;
const notes = () => [...host.querySelectorAll<HTMLElement>('[data-testid="breakeven-note"]')];
async function pressBreakeven(symbol: string) {
  await act(async () => row(symbol).querySelector<HTMLButtonElement>(`button[aria-label="Breakeven ${symbol}"]`)!.click());
}

describe('Breakeven is answered on the row it was pressed on (#13408)', () => {
  it('pressed on the second of two positions, its refusal and then its acceptance show in that row only', async () => {
    root = createRoot(host);
    act(() =>
      root!.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol={first} frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    breakeven.mockResolvedValueOnce({ ok: false, code: 'trade.protection_wrong_side', message: 'TEST the mark has not passed it' });
    await pressBreakeven(second);
    expect(breakeven.mock.calls[0]![0]).toMatchObject({ symbol: second });
    expect(notes()).toHaveLength(1);
    expect(row(second).contains(notes()[0]!)).toBe(true);
    expect(notes()[0]!.dataset).toMatchObject({ tone: 'bad', code: 'trade.protection_wrong_side' });
    expect(notes()[0]!.textContent).toBe('TEST the mark has not passed it');

    breakeven.mockResolvedValueOnce({
      ok: true,
      data: { steps: [], next: 'done', triggerPrice: '3002.1', entryPrice: '3000', closeFeeBps: '3' },
    });
    await pressBreakeven(second);
    expect(notes()).toHaveLength(1);
    expect(row(second).contains(notes()[0]!)).toBe(true);
    expect(notes()[0]!.dataset.tone).toBe('good');
    expect(notes()[0]!.textContent).toContain('Your stop rests at breakeven, 3,002.1');
  });
});

describe('Breakeven signs with the trading session when one is on (J-derivatives-32 #5, #13873)', () => {
  it("asks the door for the session key's actions, never the wallet's", async () => {
    const live = '0x2222222222222222222222222222222222222222';
    mockState.live = { address: live, privateKey: `0x${'3'.repeat(64)}`, nextTicket: 0, pendingOrder: null };
    root = createRoot(host);
    act(() =>
      root!.render(
        <TestVenueProvider
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol={first} frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    breakeven.mockResolvedValueOnce({
      ok: true,
      data: { steps: [], next: 'done', triggerPrice: '3002.1', entryPrice: '3000', closeFeeBps: '3' },
    });
    await pressBreakeven(first);
    expect(breakeven).toHaveBeenCalledTimes(1);
    expect(breakeven.mock.calls[0]![0]).toMatchObject({ symbol: first, signer: { role: 'agent', address: live } });
    expect(notes()[0]!.dataset.tone).toBe('good');
  });
});
