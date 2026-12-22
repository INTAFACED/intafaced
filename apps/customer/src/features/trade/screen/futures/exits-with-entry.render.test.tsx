// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import type { OrderIntent, VenueIntent, VenueMarket, VenueUp } from '../../venue-api';
import { SummitMode } from '../summit/summit-context';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const {
  ASOF,
  mockState,
  held,
  preview,
  bestPrices,
  run,
  createProtection,
  protectionAgent,
  prepareProtectionAgent,
  submit,
  orderByClientId,
  walletSign,
  routePreview,
} = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] } as {
    markets: VenueMarket[];
    best: { bid: string | null; ask: string | null };
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
  createProtection: vi.fn(),
  protectionAgent: vi.fn(),
  prepareProtectionAgent: vi.fn(),
  submit: vi.fn(),
  orderByClientId: vi.fn(),
  walletSign: vi.fn(),
  routePreview: vi.fn(),
  held: { exits: [] as unknown[], approved: true, signs: false, positions: [] as unknown[], orders: [] as unknown[] },
}));

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);
const readOf = (value: unknown[]) => ({ data: { asOf: ASOF, value }, failure: null, reload: vi.fn() });
const emptyRead = readOf([]);
vi.mock('./VenueProtect', async (original) => {
  const real = await original<typeof import('./VenueProtect')>();
  return {
    ...real,
    useExitSigner: () => () => ({ signer: { role: 'agent', address: '0x2222222222222222222222222222222222222222' } }),
    useSignPrepared: (owner: string) => {
      const sign = real.useSignPrepared(owner, null);
      return held.signs ? sign : async () => ({ kind: 'outcome', outcome: { definite: true, accepted: true } });
    },
  };
});

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  exitsWithEntry: true,
  closeSlippageBps: 1000,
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
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  preview.mockReset();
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

function render(status: VenueUp = STATUS, summit = false) {
  root ??= createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        risk
        resource
        wallet={{ sign: walletSign }}
        account={{ balances: emptyRead, positions: readOf(held.positions), openOrders: readOf(held.orders), fills: emptyRead }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          createProtection,
          protectionAgent,
          prepareProtectionAgent,
          submit,
          orderByClientId,
          routePreview,
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
        }}
        read={(_fn: unknown, key: string) => {
          if (key.startsWith('protections:')) return { data: { protections: [] }, failure: null, reload: vi.fn() };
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
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <SummitMode.Provider value={summit}>
            <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </SummitMode.Provider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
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

type Group = Extract<VenueIntent, { kind: 'place_orders' }>;
const idOf = (order: OrderIntent) => venueClientOrderId(STATUS.venue.id, order.clientOrderKey);
const order = (intent: OrderIntent, over: object) => ({ venueClientOrderId: idOf(intent), filled: '0', ...over });
const exitLeg = (intent: OrderIntent, over: object = {}) => ({
  definite: true,
  accepted: true,
  order: order(intent, { status: 'open', trigger: { state: 'waiting' }, ...over }),
});
const refusedLeg = {
  definite: true,
  accepted: false,
  refusal: { venueId: 'hyperliquid', code: 'venue_rejected', detail: 'TEST: too far away' },
};
type Legs = (entry: OrderIntent, exits: OrderIntent[]) => unknown[];
const answers = (legs: Legs) => async (intent: Group) => ({
  kind: 'outcome',
  clientOrderId: idOf(intent.orders[0]!),
  outcome: { definite: true, accepted: true, order: null, legs: legs(intent.orders[0]!, intent.orders.slice(1)) },
});
const FILLED: Legs = (entry, exits) => [
  { definite: true, accepted: true, order: order(entry, { status: 'filled', filled: '0.8' }) },
  ...exits.map((exit) => exitLeg(exit)),
];
const RESTS: Legs = (entry, exits) => [
  { definite: true, accepted: true, order: order(entry, { status: 'open' }) },
  ...exits.map((exit) => exitLeg(exit, { waitsForEntry: true })),
];
const LOST = async (intent: Group) => ({ kind: 'unknown', clientOrderId: idOf(intent.orders[0]!), nonce: '1' });

beforeEach(() => {
  vi.setSystemTime(new Date(ASOF));
  mockState.markets = [{ ...BTC, triggerSources: ['mark'] }];
  held.exits = [];
  held.positions = [];
  held.orders = [];
  held.approved = true;
  held.signs = false;
  run.mockReset().mockImplementation(answers(FILLED));
  createProtection.mockReset().mockResolvedValue({ ok: true, data: { restsOn: 'venue', prepared: { venueClientOrderId: '0x57' } } });
  protectionAgent.mockReset().mockResolvedValue({ ok: true, data: { approved: false } });
  prepareProtectionAgent.mockReset().mockResolvedValue({ ok: false, message: 'TEST: not approved' });
  orderByClientId.mockReset().mockResolvedValue({ ok: true, data: { asOf: ASOF, value: null } });
  routePreview.mockReset();
});
afterEach(() => vi.useRealTimers());

const shown = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const reviewed = (line: string) => document.querySelector(`[data-line="${line}"]`)?.textContent;
const sentKinds = () => run.mock.calls.map(([intent]) => (intent as VenueIntent).kind);

async function reviewLong(
  kind: 'Market' | 'Limit',
  exits: { stop?: string; target?: string } = { stop: '85000' },
  status: VenueUp = STATUS,
  summit = false,
) {
  render(status, summit);
  await chooseType(kind);
  type(ticketField('Size (BTC)'), '0.8');
  if (kind === 'Limit') type(ticketField('Price'), '89000');
  if (exits.stop) type(ticketField('Stop loss (optional)'), exits.stop);
  if (exits.target) type(ticketField('Take profit (optional)'), exits.target);
  await press(button(ticket(), 'Review long'));
}
async function confirm(sheet = 'venue-review', key = 'Open long') {
  await press(button(shown(sheet)!, key));
  await act(async () => {});
}

describe('an entry with exits, on a venue that takes them as one action', () => {
  // Catches: an exit signed that the review did not show, a second signature for the stop, or a stop said to be set that never left;
  // the pieces each have their own test and none presses Confirm.
  it('one review, one Confirm, one action; the stop is said to stand on what filled', async () => {
    await reviewLong('Market');
    expect(reviewed('stop_loss')).toBe('85,000 USDC, signed with this order. Worst price once it triggers: 76,500 USDC');
    expect(run).not.toHaveBeenCalled();
    await confirm();
    expect(sentKinds()).toEqual(['place_orders']);
    const [entry, stop, ...rest] = (run.mock.calls[0]![0] as Group).orders;
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({ side: 'buy', type: 'market', amount: '0.8', reduceOnly: false });
    expect(stop).toMatchObject({
      side: 'sell',
      amount: '0.8',
      price: '76500',
      reduceOnly: true,
      parentClientOrderKey: entry!.clientOrderKey,
    });
    expect(shown('venue-attached')?.textContent).toBe('Stop loss set on the 0.8 this order filled');
    expect(createProtection).not.toHaveBeenCalled();
  });

  // Catches: exits that wait for a resting order shown as set, or the part that fills first not said to be bare.
  it('a resting entry: the venue holds them until the whole order has filled, and one key covers the parts before that', async () => {
    run.mockImplementation(answers(RESTS));
    await reviewLong('Limit', { stop: '85000', target: '95000' });
    await confirm();
    expect(shown('venue-attached')).toBeNull();
    expect(shown('venue-attached-whole')?.textContent).toContain(
      'The venue holds your take profit and stop loss with this order, and sets them once the whole order has filled.',
    );
    expect(shown('venue-attached-whole')?.textContent).toContain('Until then a part that fills is not covered by the venue.');
    expect(prepareProtectionAgent).not.toHaveBeenCalled();
    await press(button(shown('venue-attached-whole')!, 'Approve the agent permission in your wallet'));
    expect(prepareProtectionAgent).toHaveBeenCalledTimes(1);
    expect(shown('venue-attached-whole')?.dataset.covered).toBe('false');
    expect(sentKinds()).toEqual(['place_orders']);
  });

  // Catches: the approval asked again of someone who gave it, or a part said to be bare that our engine covers; both states have a valid shape.
  it('a resting entry of someone who lets our engine sign is covered part by part, with nothing to press', async () => {
    protectionAgent.mockResolvedValue({ ok: true, data: { approved: true } });
    run.mockImplementation(answers(RESTS));
    await reviewLong('Limit');
    await confirm();
    expect(shown('venue-attached-whole')?.textContent).toContain('Our engine covers each part that fills before then');
    expect(shown('venue-attached-whole')?.querySelector('button')).toBeNull();
  });

  // Catches: a filled position shown as protected because the action was accepted, or one key that sets both exits again.
  it('an exit the venue refused is said at once, and one key sets that one alone', async () => {
    run.mockImplementation(answers((entry, [, target]) => [FILLED(entry, [])[0], refusedLeg, exitLeg(target!)]));
    await reviewLong('Market', { stop: '85000', target: '95000' });
    await confirm();
    const missing = shown('venue-attached-missing')!;
    expect(missing.getAttribute('role')).toBe('alert');
    expect(missing.textContent).toContain('Take profit set on the 0.8 this order filled');
    expect(missing.textContent).toContain('This position has no stop loss. The venue refused it: TEST: too far away');
    expect(missing.querySelectorAll('button')).toHaveLength(1);
    await press(button(missing, 'Set the stop loss'));
    await act(async () => {});
    expect(createProtection.mock.calls.map(([req]) => [req.kind, req.quantity, req.triggerPrice])).toEqual([['stop_loss', '0.8', '85000']]);
    expect(sentKinds()).toEqual(['place_orders']);
    expect(shown('venue-attached')?.textContent).toBe('Take profit and stop loss set on the 0.8 this order filled');
  });

  // Catches: an action the venue accepted read as a placed order when its entry was refused, with exits read back that never existed.
  it('an entry the venue refused is refused once, with no word on exits', async () => {
    run.mockImplementation(answers(() => [refusedLeg, refusedLeg]));
    await reviewLong('Market');
    await confirm();
    expect(shown('venue-review')?.textContent).toContain('TEST: too far away');
    expect(['venue-attached', 'venue-attached-missing', 'venue-attached-whole', 'venue-attached-unsaid'].map(shown)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(orderByClientId).not.toHaveBeenCalled();
  });

  // Catches: a lost answer that leads to a second position or a second stop, or to a stop nobody confirmed being shown as set.
  it('a lost answer is read back by the ids it was signed with, and never sent again', async () => {
    vi.useFakeTimers({ now: new Date(ASOF) });
    const readBackEnds = () => act(() => vi.advanceTimersByTimeAsync(20_000));
    run.mockImplementation(LOST);
    await reviewLong('Market');
    await confirm();
    await readBackEnds();
    const unsaid = shown('venue-attached-unsaid')!;
    expect(unsaid.dataset.what).toBe('order');
    expect(unsaid.textContent).toContain('The venue has not said whether it took this order.');

    const orders = (run.mock.calls[0]![0] as Group).orders;
    const onVenue = new Map(FILLED(orders[0]!, orders.slice(1)).map((leg, i) => [idOf(orders[i]!), (leg as { order: object }).order]));
    orderByClientId.mockImplementation(async (_owner: string, id: string) => ({
      ok: true,
      data: { asOf: ASOF, value: onVenue.get(id) ?? null },
    }));
    await press(button(unsaid, 'Read it again'));
    await readBackEnds();
    expect(shown('venue-attached')?.textContent).toBe('Stop loss set on the 0.8 this order filled');
    expect(new Set(orderByClientId.mock.calls.map(([, id]) => id))).toEqual(new Set(orders.map(idOf)));
    expect(run).toHaveBeenCalledTimes(1);
    expect(createProtection).not.toHaveBeenCalled();
  });

  // Catches: the routed review sending the entry alone while it shows its exits as signed with it.
  it('the routed review signs the same one action, on the venue it names', async () => {
    routePreview.mockResolvedValue({
      ok: true,
      data: {
        symbol: 'BTC-PERP',
        side: 'buy',
        amount: '0.8',
        quoteAsset: 'USDC',
        chosen: {
          venueId: 'hyperliquid',
          displayName: 'TEST Venue',
          test: true,
          shownBest: null,
          preview: { venueId: 'hyperliquid', ...(await preview()).data },
          cost: {
            venueId: 'hyperliquid',
            fillsNow: '0',
            averagePrice: null,
            fillsWhole: false,
            notional: '71200',
            knownFees: '1',
            total: '71201',
            unknownFees: [],
          },
        },
        others: [],
        excluded: [],
        reason: 'only_venue',
        at: ASOF,
      },
    });
    await reviewLong('Limit', { stop: '85000' }, { ...STATUS, routes: true });
    expect(reviewed('stop_loss')).toContain('signed with this order');
    await confirm('venue-route-review');
    expect(sentKinds()).toEqual(['place_orders']);
    expect(run.mock.calls[0]![1]).toMatchObject({ venueId: 'hyperliquid' });
    expect(shown('venue-attached')?.textContent).toBe('Stop loss set on the 0.8 this order filled');
  });
});

// Catches: a venue or a service that can't take one action being sent one, or its stop still called attached before it exists.
it('a service that doesn’t offer it keeps today’s path, and the review says the stop follows the fill', async () => {
  run.mockImplementation(async (intent: OrderIntent) => ({
    kind: 'outcome',
    clientOrderId: '0x0e17',
    outcome: { definite: true, accepted: true, order: order(intent, { status: 'filled', filled: '0.8' }) },
  }));
  await reviewLong('Market', { stop: '85000' }, { ...STATUS, exitsWithEntry: undefined });
  expect(reviewed('stop_loss')).toBe('85,000 USDC, sent on its own right after this order: until it is set, what fills has no stop loss');
  await confirm();
  expect(sentKinds()).toEqual(['place_order']);
  expect(createProtection).toHaveBeenCalledTimes(1);
});

describe('an add to a long that has no stop, with a stop of its own', () => {
  const long = (size: string) => ({
    symbol: 'BTC-PERP',
    side: 'long',
    size,
    entryPrice: '88000',
    markPrice: '90000',
    liquidationPrice: { known: false },
    unrealisedPnl: '0',
    margin: '1000',
    leverageBps: 100000,
    marginMode: 'isolated',
  });
  const receipt = () => shown('venue-stop-receipt');
  const add = async () => {
    held.positions = [long('0.2')];
    await reviewLong('Market', { stop: '85000' }, STATUS, true);
    expect(['after-fill', 'new-stop', 'without-stop'].map(reviewed)).toEqual(['Long 1 BTC', '0.8 BTC at 85,000', '0.2 BTC']);
    await confirm('venue-review', 'Add to long');
  };
  const venueShows = (positions: unknown[], orders: unknown[]) => {
    held.positions = positions;
    held.orders = orders;
    render(STATUS, true);
  };

  // Catches: "Filled" read as "all of it is stopped": the cover said from what was sent, or from a position and a list of orders that don't agree yet; the figures have tests of their own and none sends an order.
  it('is answered with what the stop covers, once the venue shows both the size and the stop', async () => {
    await add();
    expect(receipt()?.dataset.cover).toBe('checking');
    expect(receipt()?.textContent).toBe('0.8 BTC filledChecking stop coverage…');
    venueShows([long('1')], []);
    expect(receipt()?.dataset.cover).toBe('checking');
    const [, stop] = (run.mock.calls[0]![0] as Group).orders;
    const rests = {
      ...order(stop!, { remaining: '0.8', amount: '0.8', status: 'open' }),
      symbol: 'BTC-PERP',
      side: 'sell',
      reduceOnly: true,
    };
    const trigger = { price: '85000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null };
    venueShows(
      [long('1')],
      [{ ...rests, type: 'stop_loss', price: '76500', lockedAsset: 'USDC', timeInForce: 'GTC', averagePrice: null, trigger }],
    );
    expect(receipt()?.querySelector('[role="status"]')?.textContent).toBe('0.8 BTC filledStop covers 0.8 of 1 BTC');
    expect(reviewed('after-fill'), 'the review keeps what was confirmed').toBe('Long 1 BTC');
  });

  // Catches: a stop the venue refused leaving "Checking…" on a position that has none; the refusal and the figure live in different states of the ticket.
  it('says there is no stop at once when the venue refused it', async () => {
    run.mockImplementation(answers((entry) => [FILLED(entry, [])[0], refusedLeg]));
    await add();
    venueShows([long('1')], []);
    expect(receipt()?.querySelector('[role="status"]')?.textContent).toBe('0.8 BTC filledNo stop on 1 BTC');
    expect(button(receipt()!, 'Exit orders')).toBeTruthy();
  });
});
