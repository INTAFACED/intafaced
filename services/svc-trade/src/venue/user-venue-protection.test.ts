import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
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
  parseInstantOrderMaxQuote,
  requireMarketSpreadLimitBps,
  spreadTooWide,
  type ConnectedUserVenue,
} from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

// J-cex-spot-01: the owner's price protection bounds a spot market order on the server, on preview and prepare. TEST.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111d1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const owner = '0x00000000000000000000000000000000000000a1';
const signer = { role: 'owner' as const, address: owner };

const MARKET: UserVenueMarket = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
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
  // TEST: published rules, so the door takes the order (J-cex-spot-04 #6).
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
/** A spot market whose venue publishes no smallest order value and no band (J-cex-spot-04 #6), and a perpetual with none. */
const BARE: UserVenueMarket = { ...MARKET, symbol: 'BAR-USDC', baseAsset: 'BAR', minOrderNotional: null, priceBandBps: null };
const BARE_PERP: UserVenueMarket = { ...PERP, symbol: 'BAR-PERP', minOrderNotional: null, priceBandBps: null, maxOpenOrders: null };

/** A TEST venue that records what it was asked to preview and prepare, with a book the test sets. */
function stubVenue(best: { bid: Amount | null; ask: Amount | null }) {
  const asked = { previews: 0, prepares: 0 };
  const venueId = 'stub';
  const at = () => new Date();
  const venue = {
    venue: { id: venueId, displayName: 'stub TEST venue', kind: 'external-dex', sequencedDepth: true, proofLevel: 'simulator' },
    markets: async () => ({ venueId, value: [MARKET, PERP, BARE, BARE_PERP], asOf: at() }),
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

/** A labelled TEST spread limit, wide of the stub's 20-wide book (3.3 bps of its bid). */
const TEST_SPREAD_LIMIT_BPS = 100;

function door(
  slippageCapBps: number | null,
  best = { bid: a('59990') as Amount | null, ask: a('60010') as Amount | null },
  spreadLimitBps: number | null = TEST_SPREAD_LIMIT_BPS,
  instantOrderMaxQuote: Amount | null = null,
) {
  const { venue, asked } = stubVenue(best);
  const d = new UserVenueDoor({
    connect: async () => venue,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
    slippageCapBps,
    spreadLimitBps,
    instantOrderMaxQuote,
    // A labelled TEST close tolerance: 10%, so a reduce-only close is priced.
    closeSlippageBps: 1000,
    now: () => new Date(),
    // Our listing shows the one market these orders use (J-cex-spot-16).
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP', 'BAR-USDC', 'BAR-PERP'], 'stub')),
  });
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
    // 60010 × 1.005 = 60310.05 → 60310; 59990 × 0.995 = 59690.05 → 59691: never past the protection.
    expect(marketProtectionBound('buy', { bid: a('59990'), ask: a('60010') }, 50, a('1'))).toBe(a('60310'));
    expect(marketProtectionBound('sell', { bid: a('59990'), ask: a('60010') }, 50, a('1'))).toBe(a('59691'));
    expect(marketProtectionBound('buy', { bid: a('1'), ask: null }, 50, a('1'))).toBeNull();
    expect(marketProtectionBound('sell', { bid: null, ask: a('1') }, 50, a('1'))).toBeNull();
  });
});

describe('marketProtectionBound: a price the venue takes', () => {
  it('BTC-PERP at about 62,424 with a 50 bps cap: 5 significant figures, rounded toward the market', () => {
    // 62432 × 1.005 = 62744.16 → 62744 (a buy's cap down); 62423 × 0.995 = 62110.885 → 62111 (a sell's floor up).
    expect(marketProtectionBound('buy', { bid: a('62423'), ask: a('62432') }, 50, a('0.1'))).toBe(a('62744'));
    expect(marketProtectionBound('sell', { bid: a('62423'), ask: a('62432') }, 50, a('0.1'))).toBe(a('62111'));
  });

  it('a cap finer than one price step still bounds past the best price, by the nearest step (J-cex-spot-11 #3)', () => {
    // 10 × 1.0001 = 10.001 would round down to the ask itself and leave no slippage limit.
    expect(marketProtectionBound('buy', { bid: a('9.99'), ask: a('10') }, 1, a('0.01'))).toBe(a('10.01'));
    expect(marketProtectionBound('sell', { bid: a('10'), ask: a('10.01') }, 1, a('0.01'))).toBe(a('9.99'));
  });
});

describe('the owner spread limit (J-cex-spot-03 #2)', () => {
  it('spreadTooWide: the ask further above the bid than the limit, in bps of the bid; a missing side is never within', () => {
    // 59990 → 60010 is 20 wide: 3.33 bps of the bid.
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
    // Reduce-only close is never blocked by a blank slippage cap.
    const perpClose = order({ symbol: 'BTC-PERP', side: 'sell', price: a('58000'), reduceOnly: true });
    expect(await refusal(() => blank.d.preview(principal, owner, perpClose))).toBe('passed');
    expect(blank.asked.previews).toBe(1);
    // With a cap published, the futures ticket's typed worst price goes to the venue as typed.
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
    // The bound is 60310 (60310.05 rounded toward the market), the desk's own worst price.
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
    const limit = order({ type: 'limit', timeInForce: 'GTC', price: a('70000') });
    expect(await refusal(() => d.preview(principal, owner, limit))).toBe('passed');
    expect((await d.prepare(principal, { owner, signer, intent: limit })).reused).toBe(false);
  });
});

describe('POST /api/v1/venue/preview and /prepare answer the protection refusals typed', () => {
  let app: FastifyInstance;
  afterEach(async () => app?.close());

  async function mount(cap: number | null) {
    app = Fastify();
    attachUserVenueRoutes(
      app,
      new UserVenueRouter({ doors: [door(cap).d], store: new InMemoryPreparedActionStore(), now: () => new Date() }),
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
    // Inside the owner's 50 bps (60310), past the trader's 10 bps (60070).
    const tight = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer, intent: wire(order({ price: a('60200') })), slippageBps: 10 },
    });
    expect(tight.json()).toMatchObject({ intafacedCode: 'trade.venue.price_outside_protection' });
    // This door's owner value for the largest instant order is blank: an instant send refuses.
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
    // The alert's own worst price also passes through on a bare spot market.
    expect(
      await refusal(() =>
        d.prepare(principal, { owner, signer, intent: { ...limit, clientOrderKey: 'order:u:2' } }, { ownWorstPrice: true }),
      ),
    ).toBe('passed');
    expect(asked).toEqual({ previews: 1, prepares: 2 });

    // A blank owner cap still refuses a market order on the same bare spot market, without asking the venue.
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

// The owner's largest instant order, which the trader may lower, and the trader's own slippage inside the owner's cap. TEST.
describe('an instant order is held to the largest instant order', () => {
  const BOOK = { bid: a('59990') as Amount | null, ask: a('60010') as Amount | null };
  // A labelled TEST owner value: 5000 USDC of quote.
  const TEST_INSTANT_MAX = a('5000');
  const limit = (amount: string) => order({ type: 'limit', timeInForce: 'GTC', price: a('60000'), amount: a(amount) });

  it('an instant order worth more than the owner value refuses trade.instant_over_cap and nothing is prepared; at the value, or reviewed, it passes', async () => {
    const { d, asked } = door(50, BOOK, TEST_SPREAD_LIMIT_BPS, TEST_INSTANT_MAX);
    // 0.1 × 60000 = 6000 > 5000.
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.1'), instant: true }))).toBe(
      'trade.instant_over_cap',
    );
    expect(asked.prepares).toBe(0);
    // 0.0833 × 60000 = 4998 ≤ 5000.
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.0833'), instant: true }))).toBe('passed');
    // The same large order through the review is not an instant order.
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.1') }))).toBe('passed');
    expect(asked.prepares).toBe(2);
  });

  it('a blank owner value refuses every instant order trade.instant_cap_unset; a reviewed order still passes', async () => {
    const { d, asked } = door(50, BOOK, TEST_SPREAD_LIMIT_BPS, null);
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.0001'), instant: true }))).toBe(
      'trade.instant_cap_unset',
    );
    expect(asked.prepares).toBe(0);
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.0001') }))).toBe('passed');
  });

  it("the trader's own lower cap holds; one above the owner value never raises it", async () => {
    const { d } = door(50, BOOK, TEST_SPREAD_LIMIT_BPS, TEST_INSTANT_MAX);
    // 0.02 × 60000 = 1200: inside the owner's 5000, past the trader's 1000.
    expect(
      await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.02'), instant: true, instantMaxQuote: '1000' })),
    ).toBe('trade.instant_over_cap');
    expect(
      await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.016'), instant: true, instantMaxQuote: '1000' })),
    ).toBe('passed');
    // 6000 is past the owner's 5000 even with the trader asking for 10000.
    expect(
      await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.1'), instant: true, instantMaxQuote: '10000' })),
    ).toBe('trade.instant_over_cap');
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: limit('0.01'), instant: true, instantMaxQuote: '0' }))).toBe(
      'trade.instant_cap_invalid',
    );
  });
});

describe("a market order is bounded by the trader's own slippage inside the owner's cap", () => {
  it('a tighter trader slippage bounds the worst price; one above the owner cap refuses trade.slippage_above_cap', async () => {
    const { d, asked } = door(50);
    // The owner's 50 bps bound is 60310; the trader's 10 bps bound is 60010 × 1.001 = 60070.01, rounded down to 60070.
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order({ price: a('60200') }), slippageBps: 10 }))).toBe(
      'trade.venue.price_outside_protection',
    );
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order({ price: a('60070') }), slippageBps: 10 }))).toBe(
      'passed',
    );
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order({ price: a('60070') }), slippageBps: 60 }))).toBe(
      'trade.slippage_above_cap',
    );
    expect(await refusal(() => d.prepare(principal, { owner, signer, intent: order({ price: a('60070') }), slippageBps: 0 }))).toBe(
      'trade.slippage_invalid',
    );
    expect(asked.prepares).toBe(1);
  });
});

describe('TRADE_INSTANT_ORDER_MAX_QUOTE at start-up', () => {
  it('blank is no value; a positive decimal is the value; zero or a word stops the boot', () => {
    expect(parseInstantOrderMaxQuote('')).toBeNull();
    expect(parseInstantOrderMaxQuote('  ')).toBeNull();
    expect(parseInstantOrderMaxQuote('10000')).toBe(a('10000'));
    expect(() => parseInstantOrderMaxQuote('0')).toThrow();
    expect(() => parseInstantOrderMaxQuote('lots')).toThrow();
  });
});
