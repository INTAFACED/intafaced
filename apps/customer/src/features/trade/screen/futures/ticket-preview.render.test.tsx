// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
const SUMMARY = {
  asset: 'USDC',
  equity: '5000',
  free: '5000',
  withdrawable: '5000',
  usedMargin: '0',
  maintenanceMargin: '0',
  marginRatio: { known: false },
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const world = {
  markets: [] as unknown[],
  owner: null as string | null,
  wallets: [] as { info: { uuid: string; name: string } }[],
  connect: vi.fn(),
  switchNetwork: vi.fn(),
  wrongNetwork: false,
  run: vi.fn(),
  leverageChange: null as unknown,
  leverageSet: null as unknown,
  crossAvailable: null as string | null,
  positions: null as VenuePosition[] | null,
  builder: null as VenueUp['builder'],
  balances: null as { asset: string; free: string; locked: string; total: string }[] | null,
};
const EMPTY_READ = { data: null, failure: null, reload: vi.fn() };
const quietApi = { call: () => new Promise(() => {}) };
vi.mock('../desk/VenueMarketData', () => ({ VenueMarketPanel: () => null, TAPE_ROWS: 20 }));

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
  sessionStorage.clear();
  world.markets = [BTC];
  world.wallets = [];
  world.owner = null;
  world.connect.mockReset();
  world.switchNetwork.mockReset();
  world.wrongNetwork = false;
  world.run.mockReset();
  world.leverageChange = null;
  world.leverageSet = null;
  world.crossAvailable = null;
  world.positions = null;
  world.builder = null;
  world.balances = null;
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  sessionStorage.clear();
});

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner={world.owner}
        wallet={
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
            : { status: 'disconnected', address: null, wallets: world.wallets, connect: world.connect, problem: null }
        }
        risk
        resource
        actions={{ run: world.run, resend: vi.fn() }}
        api={{}}
        account={{
          balances: world.balances
            ? { data: { asOf: '2026-11-27T00:00:00Z', value: world.balances }, failure: null, reload: vi.fn() }
            : EMPTY_READ,
          positions: world.positions
            ? { data: { asOf: '2026-11-27T00:00:00Z', value: world.positions }, failure: null, reload: vi.fn() }
            : EMPTY_READ,
          openOrders: EMPTY_READ,
          fills: EMPTY_READ,
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets')
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.markets }, failure: null, reload: vi.fn() };
          if (key.startsWith('best:'))
            return {
              data: {
                asOf: '2026-11-27T00:00:00Z',
                value: { symbol: 'BTC-PERP', bid: '62600', ask: '62620' },
                slippageCapBps: { known: false },
              },
              failure: null,
              reload: vi.fn(),
            };
          if (key.startsWith('lev:') && world.leverageSet)
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageSet }, failure: null, reload: vi.fn() };
          if (key.startsWith('levchg:') && world.leverageChange)
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageChange }, failure: null, reload: vi.fn() };
          if (key.startsWith('perps-account-summary:') && world.crossAvailable)
            return {
              data: { asOf: '2026-11-27T00:00:00Z', value: { ...SUMMARY, crossAvailable: { known: true, value: world.crossAvailable } } },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: quietApi, userId: 'u1' }}>
          <VenueFuturesDesk
            mode={{ mode: 'on', status: { ...STATUS, builder: world.builder }, reload: vi.fn() }}
            symbol="BTC-PERP"
            frame={flatFrame}
          />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

describe('issue 15813: leverage set at the head of the ticket, its margin before it is signed, a stop past liquidation flagged', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const field = (selector: string) => ticket().querySelector<HTMLInputElement>(selector)!;
  const typeIn = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const order = () => {
    typeIn(field('input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input'), '0.01');
    typeIn(field('input[data-testid="perps-ticket-price"], [data-testid="perps-ticket-price"] input'), '62600');
  };
  const summary = () => ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;

  // Catches: the leverage setting moving back below the wallet and session blocks; the other leverage tests find it anywhere on the desk.

  // Catches: the cost block quoting the signed 20x while 5x is typed, or the venue's silence on a difference shown where no position is held; no other test types a leverage and reads the ticket's figures.

  // Catches: a first order with no leverage set and none typed priced at the box's suggested 10x, holding Review on a margin shortfall the venue never states (J-wallet-22 #4).

  // Catches: a stop that can never trigger, past the estimated liquidation price, going unflagged until the venue liquidates; the exit checks only compare the stop with the entry and the mark.

  // Catches: the ticket and its stop warning reading the liquidation of the new order alone while the trader adds to a long; only the drawn ticket joins the position, the figure and the warning.
  it('#16252: adding to an isolated long shows the whole position’s liquidation, and flags a stop past it', async () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.markets = [{ ...BTC, tickSize: '0.1', maintenanceMarginRate: { known: true, value: '0.005' } }];
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' };
    const [recorded] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).positions;
    world.positions = [
      {
        ...recorded!,
        symbol: 'BTC-PERP',
        size: '0.246',
        entryPrice: '3001',
        markPrice: '3000',
        unrealisedPnl: '-0.246',
        marginMode: 'isolated',
        margin: '147.6492',
        leverageBps: 50_000,
        liquidationPrice: { known: true, value: '2415.8' },
      },
    ];
    render();
    typeIn(field('input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input'), '0.1');
    typeIn(field('input[data-testid="perps-ticket-price"], [data-testid="perps-ticket-price"] input'), '2000');
    const row = [...ticket().querySelectorAll('[data-testid="venue-ticket-summary"] [data-slot="key-value-row"]')].find((r) =>
      r.textContent?.startsWith('Liquidation, est.'),
    );
    expect(row?.querySelector('dd bdi')?.textContent).toBe('2,182.9');
    expect(row?.querySelector('.lt-kv-note')?.textContent).toBe('For your whole position after this order');
    const stop = field('input[aria-label="Stop loss (optional)"]');
    typeIn(stop, '1800');
    expect(ticket().querySelector('[data-testid="venue-stop-past-liquidation"]')?.textContent).toContain('liquidation price, 2,182.9');
    typeIn(stop, '2300');
    expect(ticket().querySelector('[data-testid="venue-stop-past-liquidation"]')).toBeNull();
  });

  // Catches: a cross long told its stop comes after a liquidation that its account's free money keeps away, as if only the order's own margin backed it; only the account's own figure tells the two apart.

  // Catches: one cross order shown with two liquidation prices, the account's in the stop's warning and the order's own in the row below it; each figure is right by itself.
  it('a cross order has one liquidation price: the row and the stop’s warning both count the whole account', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    const marginTiers = {
      known: true as const,
      value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
    };
    world.markets = [{ ...BTC, marginTiers }];
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    const shown = (crossAvailable: string | null) => {
      world.crossAvailable = crossAvailable;
      render();
      order();
      const row = () => summary().match(/Liquidation, est\.(.*)$/)?.[1] ?? '';
      const before = row();
      typeIn(field('input[aria-label="Stop loss (optional)"]'), '58000');
      const after = row();
      const warned = ticket()
        .querySelector('[data-testid="venue-stop-past-liquidation"]')
        ?.textContent?.match(/liquidation price, ([\d,.]+):/)?.[1];
      act(() => root!.unmount());
      root = null;
      expect(after).toBe(before);
      return { row: before, warned };
    };
    const short = shown('32');
    expect(short.warned).toMatch(/^[\d,.]+$/);
    expect(short.row.startsWith(short.warned!)).toBe(true);
    expect(short.row).toContain('With your whole account behind it');
    expect(shown('5000').row).toMatch(/^None: your whole account covers this order/);
    expect(shown(null).row).toBe('Not known: your whole account counts, and its figures aren’t read');
  });
});
