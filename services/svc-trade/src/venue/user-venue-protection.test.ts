import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueMarket, VenueIntent } from '@intafaced/venue-contracts';
import { TradeError } from '../spot/types.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueRouter } from './venue-router.js';
import {
  UserVenueDoor,
  UserVenueDoorError,
  marketProtectionBound,
  requireMarketSpreadLimitBps,
  spreadTooWide,
  type ConnectedUserVenue,
  type PrepareRequest,
  type UserVenueDoorDeps,
} from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111d1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const owner = '0x00000000000000000000000000000000000000a1';
const signer = { role: 'owner' as const, address: owner };

const MARKET: UserVenueMarket = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  marginBalance: null,
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: a('1'),
  lotSize: a('0.0001'),
  makerFeeBps: { known: false },
  takerFeeBps: { known: false },
  status: null,
  maxOrderQty: null,
  maxOrderNotional: null,
  minOrderNotional: a('1'),
  priceBandBps: a('9500'),
  maxOpenOrders: 1000,
  builderFeeCapBps: { known: false },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  marginAccount: { known: false },
  openInterest: { known: false },
  lastEvent: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
};

const PERP: UserVenueMarket = { ...MARKET, symbol: 'BTC-PERP', kind: 'perpetual', marginModes: ['cross'], maxLeverageBps: 100_000 };
const BARE: UserVenueMarket = { ...MARKET, symbol: 'BAR-USDC', baseAsset: 'BAR', minOrderNotional: null, priceBandBps: null };
const BARE_PERP: UserVenueMarket = { ...PERP, symbol: 'BAR-PERP', minOrderNotional: null, priceBandBps: null, maxOpenOrders: null };

function stubVenue(best: { bid: Amount | null; ask: Amount | null }, mark: Amount | null = null) {
  const asked = { previews: 0, prepares: 0 };
  const venueId = 'stub';
  const at = () => new Date(TEST_NOW_MS);
  const perp: UserVenueMarket = mark === null ? PERP : { ...PERP, mark: { known: true, value: mark } };
  const venue = {
    venue: { id: venueId, displayName: 'stub TEST venue', kind: 'external-dex', sequencedDepth: true, proofLevel: 'simulator' },
    markets: async () => ({ venueId, value: [MARKET, perp, BARE, BARE_PERP], asOf: at() }),
    positions: async () => ({ venueId, value: [], asOf: at() }),
    bestPrices: async (symbol: string) => ({ venueId, value: { symbol, ...best }, asOf: at() }),
    preview: async () => {
      asked.previews += 1;
      return { venueId, value: { role: 'taker' }, asOf: at() };
    },
    prepare: async (account: unknown, s: unknown, intent: VenueIntent): Promise<PreparedVenueAction> => {
      asked.prepares += 1;
      return {
        venueId,
        account: account as PreparedVenueAction['account'],
        signer: s as PreparedVenueAction['signer'],
        intent,
        nonce: String(asked.prepares),
        venueClientOrderId: `cid-${asked.prepares}`,
        typedData: {},
        digest: `0x${asked.prepares.toString(16).padStart(4, '0')}`,
        builderFee: null,
        preparedAt: at(),
      };
    },
  } as unknown as ConnectedUserVenue;
  return { venue, asked };
}

const TEST_SPREAD_LIMIT_BPS = 100;

function door(
  slippageCapBps: number | null,
  best = { bid: a('59990') as Amount | null, ask: a('60010') as Amount | null },
  spreadLimitBps: number | null = TEST_SPREAD_LIMIT_BPS,
  instantOrderMaxQuote: Amount | null = null,
  mark: Amount | null = null,
) {
  const { venue, asked } = stubVenue(best, mark);
  const deps: UserVenueDoorDeps & { instantOrderMaxQuote?: Amount | null } = {
    connect: async () => venue,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
    slippageCapBps,
    spreadLimitBps,
    instantOrderMaxQuote,
    closeSlippageBps: 1000,
    now: () => new Date(TEST_NOW_MS),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP', 'BAR-USDC', 'BAR-PERP'], 'stub')),
  };
  const d = new UserVenueDoor(deps);
  return { d, asked };
}

let n = 0;
const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-USDC',
  side: 'buy',
  type: 'market',
  amount: a('0.1'),
  price: a('60311'),
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: `order:${USER}:protection-test:${(n += 1)}`,
  builderFee: null,
  ...over,
});

async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof TradeError || error instanceof UserVenueDoorError) return error.code;
    throw error;
  }
  return 'passed';
}

describe('marketProtectionBound: the same rounding as the desk', () => {
  it('a buy is the best ask plus the cap rounded down toward the market; a sell the best bid less the cap rounded up', () => {
    expect(marketProtectionBound('buy', { bid: a('59990'), ask: a('60010') }, 50, a('1'))).toBe(a('60310'));
    expect(marketProtectionBound('sell', { bid: a('59990'), ask: a('60010') }, 50, a('1'))).toBe(a('59691'));
    expect(marketProtectionBound('buy', { bid: a('1'), ask: null }, 50, a('1'))).toBeNull();
    expect(marketProtectionBound('sell', { bid: null, ask: a('1') }, 50, a('1'))).toBeNull();
  });
});

describe('marketProtectionBound: a price the venue takes', () => {
  it('BTC-PERP at about 62,424 with a 50 bps cap: 5 significant figures, rounded toward the market', () => {
    expect(marketProtectionBound('buy', { bid: a('62423'), ask: a('62432') }, 50, a('0.1'))).toBe(a('62744'));
    expect(marketProtectionBound('sell', { bid: a('62423'), ask: a('62432') }, 50, a('0.1'))).toBe(a('62111'));
  });

  it('a cap finer than one price step still bounds past the best price, by the nearest step (J-cex-spot-11 #3)', () => {
    expect(marketProtectionBound('buy', { bid: a('9.99'), ask: a('10') }, 1, a('0.01'))).toBe(a('10.01'));
    expect(marketProtectionBound('sell', { bid: a('10'), ask: a('10.01') }, 1, a('0.01'))).toBe(a('9.99'));
  });
});

describe('the owner spread limit (J-cex-spot-03 #2)', () => {
  it('spreadTooWide: the ask further above the bid than the limit, in bps of the bid; a missing side is never within', () => {
    expect(spreadTooWide({ bid: a('59990'), ask: a('60010') }, 4)).toBe(false);
    expect(spreadTooWide({ bid: a('59990'), ask: a('60010') }, 3)).toBe(true);
    expect(spreadTooWide({ bid: a('10000'), ask: a('10001') }, 1)).toBe(false);
    expect(spreadTooWide({ bid: null, ask: a('1') }, 1)).toBe(false);
  });

  it('blank spread limit: a market order refuses trade.spread_limit_unset ("protection not set") on preview and prepare; the venue is never asked', async () => {
    const { d, asked } = door(50, undefined, null);
    expect(await refusal(() => d.preview(principal, owner, order()))).toBe('trade.spread_limit_unset');
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order() }))).toBe('trade.spread_limit_unset');
    expect(asked).toEqual({ previews: 0, prepares: 0 });
    expect(() => requireMarketSpreadLimitBps(null)).toThrow(/protection not set/);
    expect(() => requireMarketSpreadLimitBps(0)).toThrow(/protection not set/);
  });

  it('a spread wider than the limit refuses trade.venue.spread_too_wide; nothing is prepared; a limit order is not touched', async () => {
    const { d, asked } = door(50, { bid: a('59990'), ask: a('60010') }, 3);
    expect(await refusal(() => d.preview(principal, owner, order()))).toBe('trade.venue.spread_too_wide');
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order() }))).toBe('trade.venue.spread_too_wide');
    expect(asked).toEqual({ previews: 0, prepares: 0 });
    expect(await refusal(() => d.preview(principal, owner, order({ type: 'limit', price: a('59000'), timeInForce: 'GTC' })))).toBe(
      'passed',
    );
  });
});

describe('the door bounds a spot market order by the owner protection', () => {
  it("a perpetual market open refuses trade.slippage_cap_unset when the cap is blank (J-derivatives-02 #5), while reduce-only closes pass and a set cap lets the ticket's worst price through", async () => {
    const blank = door(null);
    const perpOpen = order({ symbol: 'BTC-PERP', price: a('62000'), reduceOnly: false });
    expect(await refusal(() => blank.d.preview(principal, owner, perpOpen))).toBe('trade.slippage_cap_unset');
    expect(await refusal(() => blank.d.prepare(principal, { owner, signer, intent: perpOpen }))).toBe('trade.slippage_cap_unset');
    expect(blank.asked).toEqual({ previews: 0, prepares: 0 });
    const perpClose = order({ symbol: 'BTC-PERP', side: 'sell', price: a('58000'), reduceOnly: true });
    expect(await refusal(() => blank.d.preview(principal, owner, perpClose))).toBe('passed');
    expect(blank.asked.previews).toBe(1);
    const set = door(50);
    expect(await refusal(() => set.d.preview(principal, owner, perpOpen))).toBe('passed');
    expect(set.asked.previews).toBe(1);
  });

  it('blank cap: a market order refuses trade.slippage_cap_unset on preview and prepare, and the venue is never asked', async () => {
    const { d, asked } = door(null);
    expect(await refusal(() => d.preview(principal, owner, order()))).toBe('trade.slippage_cap_unset');
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order() }))).toBe('trade.slippage_cap_unset');
    expect(asked).toEqual({ previews: 0, prepares: 0 });
  });

  it('a buy past the bound refuses trade.venue.price_outside_protection on preview and prepare; nothing is prepared', async () => {
    const { d, asked } = door(50);
    const over = order({ price: a('60311') });
    expect(await refusal(() => d.preview(principal, owner, over))).toBe('trade.venue.price_outside_protection');
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: over }))).toBe('trade.venue.price_outside_protection');
    expect(asked).toEqual({ previews: 0, prepares: 0 });
  });

  it('a buy at the bound passes preview and prepare', async () => {
    const { d, asked } = door(50);
    expect(await refusal(() => d.preview(principal, owner, order({ price: a('60310') })))).toBe('passed');
    const prepared = await d.prepare(principal, { owner, signer, intent: order({ price: a('60310') }) });
    expect(prepared.reused).toBe(false);
    expect(asked).toEqual({ previews: 1, prepares: 1 });
  });

  it('a sell below the bound refuses; at the bound it passes', async () => {
    const { d } = door(50);
    expect(await refusal(() => d.preview(principal, owner, order({ side: 'sell', price: a('59690') })))).toBe(
      'trade.venue.price_outside_protection',
    );
    expect(await refusal(() => d.preview(principal, owner, order({ side: 'sell', price: a('59691') })))).toBe('passed');
  });

  it("an alert's order carries its own worst price: the signal desk's prepare skips the protection, and only it", async () => {
    const { d, asked } = door(null, { bid: null, ask: null });
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order() }))).toBe('trade.slippage_cap_unset');
    expect(asked.prepares).toBe(0);
    const prepared = await d.prepare(principal, { owner, signer, intent: order() }, { ownWorstPrice: true });
    expect(prepared.prepared.intent).toMatchObject({ type: 'market', price: a('60311') });
    expect(asked.prepares).toBe(1);
  });

  it('no price on the side the order meets refuses trade.no_reference_price: never an unbounded order', async () => {
    const { d, asked } = door(50, { bid: a('59990'), ask: null });
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order() }))).toBe('trade.no_reference_price');
    expect(asked.prepares).toBe(0);
  });

  it('a limit order is not bounded by it, even with the cap blank', async () => {
    const { d } = door(null);
    const limit = order({ type: 'limit', timeInForce: 'GTC', price: a('62000') });
    expect(await refusal(() => d.preview(principal, owner, limit))).toBe('passed');
    expect((await d.prepare(principal, { owner, signer, intent: limit })).reused).toBe(false);
  });
});

describe('no order may trade far past the price now, whoever sends it', () => {
  const FAR = 'trade.venue.price_outside_protection';
  const perp = (over: Partial<PlaceUserOrderIntent>) => order({ symbol: 'BTC-PERP', ...over });
  const run = (d: UserVenueDoor, intent: VenueIntent, own = false) =>
    refusal(() => d.prepare(principal, { owner, signer, intent }, own ? { ownWorstPrice: true } : {}));

  it.each([
    ['a futures market buy', perp({ price: a('66012') }), perp({ price: a('66011') })],
    ['a futures market sell', perp({ side: 'sell', price: a('53990') }), perp({ side: 'sell', price: a('53991') })],
    [
      'a futures limit buy that would fill at once',
      perp({ type: 'limit', timeInForce: 'GTC', price: a('600000') }),
      perp({ type: 'limit', timeInForce: 'GTC', price: a('60500') }),
    ],
    [
      'a spot limit sell that would fill at once',
      order({ type: 'limit', timeInForce: 'GTC', side: 'sell', price: a('6000') }),
      order({ type: 'limit', timeInForce: 'GTC', side: 'sell', price: a('59000') }),
    ],
  ])('%s: past the limit nothing is prepared, inside it the order goes', async (_name, far, near) => {
    const { d, asked } = door(50);
    expect(await refusal(() => d.preview(principal, owner, far))).toBe(FAR);
    expect(await run(d, far)).toBe(FAR);
    expect(await run(d, { ...far, clientOrderKey: `${far.clientOrderKey}:own` }, true)).toBe(FAR);
    expect(asked).toEqual({ previews: 0, prepares: 0 });
    expect(await run(d, near)).toBe('passed');
  });

  it('says in plain words what was refused and that nothing was sent', async () => {
    const { d } = door(50);
    await expect(d.prepare(principal, { owner, signer, intent: perp({ price: a('90000') }) })).rejects.toThrow(
      'This buy could trade at 90000, more than 10% above the price now (60010). Choose a price closer to the market. Nothing was sent',
    );
  });

  it('one far order in a set stops the whole set', async () => {
    const { d, asked } = door(50);
    const orders = [
      perp({ price: a('61000'), clientOrderKey: 'orders:far:1' }),
      perp({ price: a('90000'), clientOrderKey: 'orders:far:2' }),
    ];
    expect(await run(d, { kind: 'place_orders', orders, actionKey: 'orders:far' })).toBe(FAR);
    expect(asked.prepares).toBe(0);
  });

  it('a limit order that waits far from the market, and a stop, go as before', async () => {
    expect(await run(door(50).d, perp({ type: 'limit', timeInForce: 'GTC', price: a('30000') }))).toBe('passed');
    const stop = perp({
      side: 'sell',
      reduceOnly: true,
      price: a('36000'),
      trigger: { price: a('40000'), source: 'mark', role: 'stop_loss' },
    });
    expect(await run(door(50).d, stop)).toBe('passed');
  });

  it('a close has twice the room, and goes when the venue gives no price', async () => {
    const close = (price: string) => perp({ side: 'sell', reduceOnly: true, price: a(price) });
    expect(await run(door(50).d, close('48000'))).toBe('passed');
    expect(await run(door(50).d, close('30000'))).toBe(FAR);
    expect(await run(door(50, { bid: null, ask: null }).d, close('30000'))).toBe('passed');
    expect(await run(door(50, { bid: null, ask: null }, undefined, undefined, a('60000')).d, close('30000'))).toBe('passed');
  });

  it("an order near the venue's own price goes though the order book stands elsewhere; far from both, it does not", async () => {
    const at70000 = () => door(50, undefined, undefined, undefined, a('70000')).d;
    expect(await run(at70000(), perp({ price: a('77000') }))).toBe('passed');
    expect(await run(at70000(), perp({ price: a('77001') }))).toBe(FAR);
  });

  it('a futures market open with no price anywhere is refused, never sent unbounded', async () => {
    const { d, asked } = door(50, { bid: a('59990'), ask: null });
    expect(await run(d, perp({ price: a('61000') }))).toBe('trade.no_reference_price');
    expect(asked.prepares).toBe(0);
  });
});

describe('POST /api/v1/venue/preview and /prepare answer the protection refusals typed', () => {
  let app: FastifyInstance;
  afterEach(async () => app?.close());

  async function mount(cap: number | null) {
    app = Fastify();
    attachUserVenueRoutes(
      app,
      new UserVenueRouter({ doors: [door(cap).d], store: new InMemoryPreparedActionStore(), now: () => new Date(TEST_NOW_MS) }),
      {
        requirePrincipal: () => principal,
        requireTradeJurisdiction: () => true,
        slippageCapBps: cap,
        spreadLimitBps: TEST_SPREAD_LIMIT_BPS,
      },
    );
    await app.ready();
    return app;
  }
  const wire = (intent: PlaceUserOrderIntent) => ({
    ...intent,
    amount: '0.1',
    price: String(intent.price / 10n ** 18n),
  });

  it('blank cap answers 503 ExchangeNotAvailable trade.slippage_cap_unset, the custodial path’s shape', async () => {
    await mount(null);
    const res = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: wire(order()) } });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'ExchangeNotAvailable', intafacedCode: 'trade.slippage_cap_unset' });
  });

  it('a buy past the bound answers 422 InvalidOrder trade.venue.price_outside_protection', async () => {
    await mount(50);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer, intent: wire(order({ price: a('60400') })) },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'InvalidOrder', intafacedCode: 'trade.venue.price_outside_protection' });
  });

  it("the trader's slippage and an instant send travel on /prepare", async () => {
    await mount(50);
    const tight = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer, intent: wire(order({ price: a('60200') })), slippageBps: 10 },
    });
    expect(tight.json()).toMatchObject({ intafacedCode: 'trade.venue.price_outside_protection' });
    const instant = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer, intent: wire(order({ type: 'limit', timeInForce: 'GTC', price: a('60000') })), instant: true },
    });
    expect(instant.json()).toMatchObject({ intafacedCode: 'trade.instant_cap_unset' });
  });
});

describe('unpublished venue rules are left to the venue, while blank owner values still refuse (J-cex-spot-04 #6, project-state decision PR #4036)', () => {
  it('a spot market whose venue publishes no smallest order value or price band still forwards preview and prepare to the venue', async () => {
    const { d, asked } = door(50);
    const limit = order({ symbol: 'BAR-USDC', type: 'limit', timeInForce: 'GTC', price: a('59000') });
    expect(await refusal(() => d.preview(principal, owner, limit))).toBe('passed');
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit }))).toBe('passed');
    expect(
      await refusal(() =>
        d.prepare(principal, { owner, signer, intent: { ...limit, clientOrderKey: 'order:u:2' } }, { ownWorstPrice: true }),
      ),
    ).toBe('passed');
    expect(asked).toEqual({ previews: 1, prepares: 2 });

    const blankOwner = door(null);
    const market = order({ symbol: 'BAR-USDC' });
    expect(await refusal(() => blankOwner.d.preview(principal, owner, market))).toBe('trade.slippage_cap_unset');
    expect(await refusal(() => blankOwner.d.prepare(principal, { owner, signer, intent: market }))).toBe('trade.slippage_cap_unset');
    expect(blankOwner.asked).toEqual({ previews: 0, prepares: 0 });
  });

  it('the same order on a spot market that publishes all three passes, and a perpetual is not held to the spot rules', async () => {
    const { d, asked } = door(50);
    expect(await refusal(() => d.preview(principal, owner, order({ type: 'limit', timeInForce: 'GTC', price: a('59000') })))).toBe(
      'passed',
    );
    expect(await refusal(() => d.preview(principal, owner, order({ symbol: 'BAR-PERP', price: a('62000') })))).toBe('passed');
    expect(asked.previews).toBe(2);
  });
});

const prep = (d: UserVenueDoor, req: PrepareRequest & { instant?: boolean; instantMaxQuote?: string; slippageBps?: number }) =>
  d.prepare(principal, req);

describe('an instant order is held to the largest instant order', () => {
  const BOOK = { bid: a('59990') as Amount | null, ask: a('60010') as Amount | null };
  const TEST_INSTANT_MAX = a('5000');
  const limit = (amount: string) => order({ type: 'limit', timeInForce: 'GTC', price: a('60000'), amount: a(amount) });

  it('an instant order worth more than the owner value refuses trade.instant_over_cap and nothing is prepared; at the value, or reviewed, it passes', async () => {
    const { d, asked } = door(50, BOOK, TEST_SPREAD_LIMIT_BPS, TEST_INSTANT_MAX);
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.1'), instant: true }))).toBe('trade.instant_over_cap');
    expect(asked.prepares).toBe(0);
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.0833'), instant: true }))).toBe('passed');
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.1') }))).toBe('passed');
    expect(asked.prepares).toBe(2);
  });

  it('a blank owner value refuses every instant order trade.instant_cap_unset; a reviewed order still passes', async () => {
    const { d, asked } = door(50, BOOK, TEST_SPREAD_LIMIT_BPS, null);
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.0001'), instant: true }))).toBe('trade.instant_cap_unset');
    expect(asked.prepares).toBe(0);
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.0001') }))).toBe('passed');
  });

  it("the trader's own lower cap holds; one above the owner value never raises it", async () => {
    const { d } = door(50, BOOK, TEST_SPREAD_LIMIT_BPS, TEST_INSTANT_MAX);
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.02'), instant: true, instantMaxQuote: '1000' }))).toBe(
      'trade.instant_over_cap',
    );
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.016'), instant: true, instantMaxQuote: '1000' }))).toBe('passed');
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.1'), instant: true, instantMaxQuote: '10000' }))).toBe(
      'trade.instant_over_cap',
    );
    expect(await refusal(() => prep(d, { owner, signer, intent: limit('0.01'), instant: true, instantMaxQuote: '0' }))).toBe(
      'trade.instant_cap_invalid',
    );
  });
});

describe('what one press may send without its review', () => {
  const press = (over: Partial<PlaceUserOrderIntent>, best = { bid: a('60000') as Amount | null, ask: a('60010') as Amount | null }) => {
    const { d, asked } = door(50, best, TEST_SPREAD_LIMIT_BPS, a('20000'));
    const intent = order({ symbol: 'BAR-PERP', type: 'limit', timeInForce: 'GTC', price: a('60000'), ...over });
    return refusal(() => prep(d, { owner, signer, intent, instant: true, instantMaxQuote: '10000' })).then((code) => ({ code, asked }));
  };

  // Catches: a largest order judged on the margin, rounded, or on a sell's own price while the book pays more; no type or schema knows the value.
  it.each([
    ['a buy of exactly the largest', { amount: a('0.166666666666666666') }, 'passed'],
    ['a buy one unit in the last place over it', { amount: a('0.166666666666666667') }, 'trade.instant_over_cap'],
    ['a sell of exactly the largest at the bid', { side: 'sell' as const, amount: a('0.166666666666666666') }, 'passed'],
    [
      'a sell priced under the bid, worth more at the bid',
      { side: 'sell' as const, price: a('59000'), amount: a('0.168') },
      'trade.instant_over_cap',
    ],
    [
      'a sell priced over the bid, on its own price',
      { side: 'sell' as const, price: a('62000'), amount: a('0.162') },
      'trade.instant_over_cap',
    ],
    ['a close is held to the same largest order', { reduceOnly: true, side: 'sell' as const, amount: a('1') }, 'trade.instant_over_cap'],
  ])('%s', async (_says, over, code) => {
    const answer = await press(over);
    expect(answer.code).toBe(code);
    expect(answer.asked.prepares).toBe(code === 'passed' ? 1 : 0);
  });

  // Catches: a market order, an order that waits, or several at once going out without the review that says their terms.
  it('refuses a market order, an order that waits for a price, and several orders together', async () => {
    const waits: Partial<PlaceUserOrderIntent> = { trigger: { role: 'stop_loss', price: a('61000'), source: 'mark' } };
    expect((await press({ type: 'market', timeInForce: 'IOC', amount: a('0.001') })).code).toBe('trade.instant_limit_only');
    expect((await press({ ...waits, amount: a('0.001') })).code).toBe('trade.instant_limit_only');
    const { d, asked } = door(50, undefined, TEST_SPREAD_LIMIT_BPS, a('20000'));
    const legs = [1, 2].map((n) => order({ type: 'limit', timeInForce: 'GTC', price: a('60000'), clientOrderKey: `split:t:${n}` }));
    const together: PrepareRequest['intent'] = { kind: 'place_orders', actionKey: 'split:t', orders: legs };
    expect(await refusal(() => prep(d, { owner, signer, intent: together, instant: true }))).toBe('trade.instant_limit_only');
    expect(asked.prepares).toBe(0);
  });

  // Catches: a sell that nobody can value now passing as if it were worth its own price.
  it('refuses a sell while there is no bid to value it at; a buy needs none', async () => {
    const noBid = { bid: null, ask: a('60010') as Amount | null };
    expect((await press({ side: 'sell', amount: a('0.01') }, noBid)).code).toBe('trade.instant_worth_unknown');
    expect((await press({ amount: a('0.01') }, noBid)).code).toBe('passed');
  });

  // Invariant: whatever is asked, nothing is prepared at once that could trade for more than the largest order.
  it('never prepares an order that could be worth more than the largest one', async () => {
    const units = (max: bigint) => fc.bigInt({ min: 1n, max });
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('buy' as const, 'sell' as const),
        units(a('0.4')),
        units(a('90000')),
        fc.option(units(a('90000')), { nil: null }),
        async (side, amount, price, bid) => {
          const { code, asked } = await press({ side, amount, price }, { bid, ask: a('90001') });
          const mostPaid = side === 'buy' ? price : bid === null ? null : bid > price ? bid : price;
          const tooMuch = mostPaid === null || amount * mostPaid > a('10000') * a('1');
          if (tooMuch) {
            expect(asked.prepares).toBe(0);
            expect(code).not.toBe('passed');
          } else expect(code.startsWith('trade.instant')).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("a market order is bounded by the trader's own slippage inside the owner's cap", () => {
  it('a tighter trader slippage bounds the worst price; one above the owner cap refuses trade.slippage_above_cap', async () => {
    const { d, asked } = door(50);
    expect(await refusal(() => prep(d, { owner, signer, intent: order({ price: a('60200') }), slippageBps: 10 }))).toBe(
      'trade.venue.price_outside_protection',
    );
    expect(await refusal(() => prep(d, { owner, signer, intent: order({ price: a('60070') }), slippageBps: 10 }))).toBe('passed');
    expect(await refusal(() => prep(d, { owner, signer, intent: order({ price: a('60070') }), slippageBps: 60 }))).toBe(
      'trade.slippage_above_cap',
    );
    expect(await refusal(() => prep(d, { owner, signer, intent: order({ price: a('60070') }), slippageBps: 0 }))).toBe(
      'trade.slippage_invalid',
    );
    expect(asked.prepares).toBe(1);
  });
});
