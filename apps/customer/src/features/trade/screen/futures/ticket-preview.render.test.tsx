// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const world = vi.hoisted(() => ({
  markets: [] as unknown[],
  owner: null as string | null,
  wallets: [] as { info: { uuid: string; name: string } }[],
  connect: vi.fn(),
  switchNetwork: vi.fn(),
  wrongNetwork: false,
  run: vi.fn(),
  leverageChange: null as unknown,
  leverageSet: null as unknown,
}));

vi.mock('../../risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    if (key === 'venue-markets') return { data: { asOf: '2026-11-27T00:00:00Z', value: world.markets }, failure: null, reload: vi.fn() };
    if (key.startsWith('best:'))
      return {
        data: { asOf: '2026-11-27T00:00:00Z', value: { symbol: 'BTC-PERP', bid: '62600', ask: '62620' }, slippageCapBps: { known: false } },
        failure: null,
        reload: vi.fn(),
      };
    if (key.startsWith('lev:') && world.leverageSet)
      return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageSet }, failure: null, reload: vi.fn() };
    if (key.startsWith('levchg:') && world.leverageChange)
      return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageChange }, failure: null, reload: vi.fn() };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));

vi.mock('../../../protocol', async (original) => {
  const real = await original<typeof import('../../../protocol')>();
  return {
    ...real,
    useWallet: () =>
      world.wrongNetwork
        ? {
            status: 'connected',
            address: '0x1111111111111111111111111111111111111111',
            chainId: 84532,
            guard: { ok: false, code: 'chain_mismatch', configured: 421614, observed: 84532 },
            wallets: world.wallets,
            connect: world.connect,
            switchNetwork: world.switchNetwork,
            problem: null,
          }
        : { status: 'disconnected', address: null, wallets: world.wallets, connect: world.connect, problem: null },
  };
});

vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => world.owner,
    useVenueAccount: () => ({
      balances: { data: null, failure: null, reload: vi.fn() },
      positions: { data: null, failure: null, reload: vi.fn() },
      openOrders: { data: null, failure: null, reload: vi.fn() },
      fills: { data: null, failure: null, reload: vi.fn() },
    }),
    useVenueActions: () => ({ run: world.run, resend: vi.fn() }),
    useVenueApi: () => ({}),
  };
});

vi.mock('../../account/AccountMode', async (original) => ({
  ...(await original<typeof import('../../account/AccountMode')>()),
  ActionLimitWarning: () => null,
}));
const quietApi = { call: () => new Promise(() => {}) };
vi.mock('../../../session', () => ({ useApi: () => ({}), useSession: () => ({ api: quietApi, userId: 'u1' }) }));
vi.mock('../../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));
vi.mock('../desk/VenueMarketData', () => ({ VenueMarketPanel: () => null }));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'partner-sandbox' },
  chainId: 421614,
  builder: null,
  test: true,
  routes: false,
  tradesSignedBy: 'session_key',
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 400000,
  tickSize: '1',
  lotSize: '0.00001',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '62620' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.markets = [BTC];
  world.wallets = [];
  world.owner = null;
  world.connect.mockReset();
  world.switchNetwork.mockReset();
  world.wrongNetwork = false;
  world.run.mockReset();
  world.leverageChange = null;
  world.leverageSet = null;
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />),
  );
}

function type(label: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`[data-testid="venue-ticket-preview"] input[aria-label="${label}"]`);
  expect(input, label).not.toBeNull();
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the futures order form before any wallet or session', () => {
  it('J-derivatives-01 #6 (#14642): before any wallet, a typed size shows a liquidation price, with its condition', () => {
    world.markets = [{ ...BTC, maintenanceMarginRate: { known: true, value: '0.02' } }];
    render();
    type('Size (BTC)', '0.01');
    type('Leverage (times)', '5');
    const summary = host.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    expect(summary).toContain('Liquidation price51,348.4 USDC');
    expect(summary).toContain('If only this order’s margin backs it.');
    expect(summary).not.toContain('At review');
  });
});

describe('J-derivatives-01 #6: the leverage in force is one number, in the ticket', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const margin = () => host.querySelector<HTMLElement>('[data-testid="venue-margin"]')!;
  const box = () => margin().querySelector<HTMLInputElement>('input[aria-label="Leverage (times)"]')!;

  it('shows the venue’s 20x cross in the ticket, in the box, and in the Margin at line', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    const head = ticket().querySelector<HTMLElement>('[data-testid="venue-ticket-leverage"]');
    expect(head?.textContent).toContain('Cross · 20x');
    expect(head?.dataset.leverage).toBe('20');
    expect(box().value).toBe('20');
    const checked = margin().querySelector<HTMLInputElement>('input[type="radio"]:checked');
    expect(checked?.value).toBe('cross');
    expect(margin().querySelector('[data-testid="venue-leverage-unsigned"]')).toBeNull();

    for (const [id, value] of [
      ['perps-ticket-size', '0.01'],
      ['perps-ticket-price', '62600'],
    ]) {
      const field = ticket().querySelector<HTMLInputElement>(`input[data-testid="${id}"], [data-testid="${id}"] input`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const summary = ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;
    expect(summary).toContain('Margin at 20x');
    expect(summary).not.toContain('Margin at 10x');
  });

  it('a typed leverage not yet signed says the order still takes the one in force', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), '10');
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(margin().querySelector('[data-testid="venue-leverage-unsigned"]')?.textContent).toBe(
      'Orders take Cross · 20x until you sign Cross · 10x.',
    );
    expect(ticket().querySelector('[data-testid="venue-ticket-leverage"]')?.textContent).toContain('Cross · 20x');
  });

  it('before the venue answers, the ticket claims no leverage', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = null;
    render();
    expect(ticket().querySelector('[data-testid="venue-ticket-leverage"]')).toBeNull();
  });
});

describe('J-derivatives-08 #1, issue 14857: the funding rate on the ticket', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const summary = () => ticket().querySelector<HTMLElement>('[data-testid="venue-ticket-summary"]');
  const fundingLine = () => ticket().querySelector<HTMLElement>('[data-testid="venue-ticket-funding"]');
  const at = new Date(Date.now() + 30 * 60_000 + 30_000).toISOString();
  const order = () => {
    for (const [id, value] of [
      ['perps-ticket-size', '0.01'],
      ['perps-ticket-price', '62600'],
    ]) {
      const field = ticket().querySelector<HTMLInputElement>(`input[data-testid="${id}"], [data-testid="${id}"] input`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
  };

  // Catches: the cost lines losing their funding line or naming the wrong payer for the side picked (a sign flip in who
  it('shows the rate, the next payment and that a short receives it at a positive rate', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.markets = [{ ...BTC, funding: { known: true, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: at } } }];
    render();
    const short = [
      ...ticket().querySelectorAll<HTMLElement>('[data-lit-part="sides"] button, [data-lit-part="sides"] [role="radio"]'),
    ].find((b) => b.textContent === 'Short')!;
    act(() => short.click());
    order();
    expect(fundingLine()?.textContent).toBe('0.00125% every 1h, in 30m');
    expect(fundingLine()!.closest('dd')?.textContent).toContain('A short receives this rate');
  });

  // Catches: an unpublished rate drawn as 0% or dropped silently from the cost lines; the market's funding is a
  it('says the rate is not published where the venue publishes none, never a zero', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    render();
    order();
    expect(fundingLine()).toBeNull();
    expect(summary()?.textContent).toContain('Fundingnot published by this venue');
  });
});
