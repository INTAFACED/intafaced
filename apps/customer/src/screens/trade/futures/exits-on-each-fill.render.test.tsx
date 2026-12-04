// @vitest-environment happy-dom
// J-derivatives-03 #4 on the desk: a resting entry's take profit and stop loss are handed to svc-trade whole, and nothing of
// the wait lives on the page. What our engine then sets is proven in svc-trade (venue/protections.test.ts).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, held, preview, bestPrices, run, createProtection, protectionAgent, prepareProtectionAgent } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    /** Contracts whose best-price poll has not answered yet: only the fresh read at review knows their price. */
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
  createProtection: vi.fn(),
  protectionAgent: vi.fn(),
  prepareProtectionAgent: vi.fn(),
  /** What svc-trade holds for the person's resting entries. */
  held: { exits: [] as unknown[], approved: true },
}));

// ETH-PERP's book sits far from BTC-PERP's, so a worst price carried over from the other contract shows.
const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);

// The daily loss limit's read (J-derivatives-35) needs a session, which this desk has none of: the limit reads as off.
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    if (key.startsWith('entry-exits:')) return { data: { exits: held.exits }, failure: null, reload: vi.fn() };
    if (key.startsWith('protection-agent:')) return { data: { approved: held.approved }, failure: null, reload: vi.fn() };
    if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
    if (key === 'venue-gated-list')
      return {
        data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
        failure: null,
        reload: vi.fn(),
      };
    if (key.startsWith('best:') && !mockState.unpolled.includes(key.slice('best:'.length)))
      return {
        data: {
          asOf: ASOF,
          value: { symbol: key.slice('best:'.length), ...bestOf(key.slice('best:'.length)) },
          slippageCapBps: { known: true, value: '50' },
        },
        failure: null,
        reload: vi.fn(),
      };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  const empty = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => '0x1111111111111111111111111111111111111111',
    useVenueAccount: () => ({ balances: empty, positions: empty, openOrders: empty, fills: empty, reload: vi.fn() }),
    useVenueActions: () => ({ run, resend: vi.fn() }),
    useVenueApi: () => ({
      preview,
      bestPrices,
      createProtection,
      protectionAgent,
      prepareProtectionAgent,
      markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
    }),
  };
});
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));
vi.mock('./VenueProtect', async (original) => ({
  ...(await original<typeof import('./VenueProtect')>()),
  useExitSigner: () => () => ({ signer: { role: 'agent', address: '0x2222222222222222222222222222222222222222' } }),
  useSignPrepared: () => async () => ({ kind: 'outcome', outcome: { definite: true, accepted: true } }),
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '90000' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  preview.mockReset();
  // The review reads the best price fresh: here it answers as the poll does.
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockResolvedValue({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '9.045' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.027' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '9.045' },
          liquidationPrice: { known: false },
        },
      },
    },
  });
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(status: VenueUp = STATUS) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />));
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => ticket().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
  });
}
const typesGroup = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

const ENTRY_CLOID = '0x0e17';

beforeEach(() => {
  mockState.markets = [
    { ...BTC, triggerSources: ['mark'] },
    { ...BTC, symbol: 'ETH-PERP', baseAsset: 'ETH' },
  ];
  held.exits = [];
  held.approved = true;
  run.mockReset().mockResolvedValue({
    kind: 'outcome',
    clientOrderId: ENTRY_CLOID,
    outcome: { definite: true, accepted: true, order: { status: 'open', filled: '0', venueClientOrderId: ENTRY_CLOID } },
  });
  createProtection.mockReset().mockResolvedValue({ ok: true, data: { restsOn: 'entry', id: 'e1' } });
  protectionAgent.mockReset().mockResolvedValue({ ok: true, data: { approved: true } });
  prepareProtectionAgent.mockReset().mockResolvedValue({ ok: false, message: 'TEST: not approved' });
});

const calls = () => createProtection.mock.calls.map(([req]) => [req.kind, req.quantity, req.triggerPrice, req.attachTo !== undefined]);
const line = () => document.querySelector('[data-testid="venue-attached"]')?.textContent;
const notice = () => host.querySelector<HTMLElement>('[data-testid="entry-exits"]');
const exit = (over: object) => ({
  id: 'e1',
  symbol: 'BTC-PERP',
  kind: 'stop_loss',
  triggerPrice: '85000',
  status: 'waiting',
  unprotected: '0',
  failure: null,
  ...over,
});

async function placeRestingLong() {
  render();
  await press(button(typesGroup(), 'Limit'));
  type(field('Size (BTC)'), '0.8');
  type(field('Price'), '89000');
  type(field('Stop loss (optional)'), '85000');
  type(field('Take profit (optional)'), '95000');
  await press(button(ticket(), 'Review long'));
  const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
  const confirm = [...review.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Open long')!;
  await press(confirm);
  await act(async () => {});
}

const WHOLE = [
  ['stop_loss', '0.8', '85000', true],
  ['take_profit', '0.8', '95000', true],
];

describe("a resting entry's stop and target, on a venue that links no exits", () => {
  it.each(['open', 'partially_filled'])(
    'are handed over on the whole entry when it is %s, for our engine to set as it fills',
    async (status) => {
      run.mockResolvedValue({
        kind: 'outcome',
        clientOrderId: ENTRY_CLOID,
        outcome: {
          definite: true,
          accepted: true,
          order: { status, filled: status === 'open' ? '0' : '0.5', venueClientOrderId: ENTRY_CLOID },
        },
      });
      await placeRestingLong();
      expect(calls()).toEqual(WHOLE);
      expect(line()).toContain('even with this page closed');
      expect(prepareProtectionAgent).not.toHaveBeenCalled();
    },
  );

  it('ask for the agent permission our engine signs with, when the venue lists none', async () => {
    protectionAgent.mockResolvedValue({ ok: true, data: { approved: false } });
    await placeRestingLong();
    expect(prepareProtectionAgent).toHaveBeenCalledTimes(1);
  });

  it('say so when svc-trade refuses to hold one', async () => {
    createProtection.mockResolvedValue({ ok: false, code: 'trade.protection_agent_key_unset', message: 'no key seed is set' });
    await placeRestingLong();
    expect(document.querySelector('[data-testid="venue-attached-failed"]')?.textContent).toContain(
      'The stop loss was not set: no key seed is set',
    );
  });

  it('are still shown with another market open, and after a reload', async () => {
    held.exits = [exit({})];
    render();
    const waits = 'BTC-PERP: Stop loss at 85,000 is set as the order fills.';
    expect(notice()?.textContent).toBe(waits);
    await press(host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="ETH-PERP"]')!);
    expect(notice()?.textContent).toBe(waits);
    act(() => root!.unmount());
    render();
    expect(notice()?.textContent).toBe(waits);
  });

  it('say plainly what filled with no stop, and offer the permission that sets it', () => {
    held.exits = [exit({ unprotected: '0.5' })];
    held.approved = false;
    render();
    expect(notice()?.querySelector('[role="alert"]')?.textContent).toBe('BTC-PERP: 0.5 filled with no stop loss.');
    expect(button(notice()!, 'Approve the agent permission in your wallet').disabled).toBe(false);
  });

  it('say why one was not set', () => {
    held.exits = [exit({ status: 'failed', unprotected: '0.5', failure: 'your account is frozen' })];
    render();
    expect(notice()?.querySelector('[role="alert"]')?.textContent).toBe(
      'BTC-PERP: the stop loss at 85,000 was not set: your account is frozen. Set it with the position’s exit orders.',
    );
  });
});

it('on a venue that links exits: attaches them to the whole entry, which the venue arms on what it fills', async () => {
  createProtection.mockResolvedValue({ ok: true, data: { restsOn: 'venue' } });
  await placeRestingLong();
  expect(calls()).toEqual(WHOLE);
  expect(line()).toBe('Take profit and stop loss attached to this order: the venue arms them on what it fills');
});
