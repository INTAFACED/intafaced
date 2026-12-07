import { describe, expect, it } from 'vitest';
import { expectStoredShape, redesignApp, refuse, rest, trpc, type Upstream } from './harness.test-support.js';
import { OPTIONS_ACCOUNT_ROUTES } from './options-account.js';

// Every figure below is TEST: upstream answers in svc-trade's and svc-identity's own reply shapes.
const USER = '11111111-1111-4111-8111-111111111111';
const ME = '/api/identity/trpc/me';
const POSITIONS = '/api/trade/trpc/options.paperPositions';
const ACCOUNT = '/api/trade/trpc/options.paperAccount';
const POLICY = '/api/trade/trpc/options.policy';

const held = {
  marketId: 'TEST-opt-1',
  symbol: 'TEST-C-100',
  underlying: 'TEST',
  type: 'call',
  strike: '100',
  expiry: '2027-01-29T08:00:00.000Z',
  side: 'long',
  qty: '2',
  contractSize: '1',
  avgPrice: '5.5',
  cost: '11',
  realized: '0',
  mark: '6',
  unrealized: '1',
  settledAt: null,
  settleMark: null,
  paper: true,
};
const settled = {
  ...held,
  marketId: 'TEST-opt-2',
  symbol: 'TEST-P-90',
  type: 'put',
  strike: '90',
  qty: '0',
  cost: '0',
  settledAt: '2026-11-27T08:00:00.000Z',
  settleMark: '95',
  mark: null,
  unrealized: null,
};

const policy = {
  socket: 'socket.options-settlement-asset-law',
  settlementLawUnsetCode: 'trade.options_settlement_law_unset',
  fixingUnconfiguredCode: 'trade.options_fixing_unconfigured',
  termsIncompleteCode: 'trade.options_terms_incomplete',
  settlementAssetLawStamped: false,
  settlementFixingConfigured: false,
  statusLine: 'TEST',
  residual: 'TEST',
  blockers: ['settlement_asset_law', 'settlement_fixing', 'european_terms'],
  allowed: { nonOptionsListing: true, optionsListing: true, optionsOrders: true, paperOptionsOrders: true, liveOptionsOrders: false },
  europeanOnly: true,
  fullCollateralV1: true,
  inventsLiveSet: false,
  inventsSettlementAsset: false,
  inventsIvSurface: false,
  ordersStillRefuseUntilEngine: false,
  liveOrdersStillRefuse: true,
  paperEngine: true,
};

const order = (id: string, symbol: string, status: string) => ({
  id,
  clientOrderId: null,
  timestamp: 1,
  datetime: '2026-12-01T00:00:00.000Z',
  symbol,
  type: 'limit',
  side: 'buy',
  timeInForce: 'GTC',
  price: '5.5',
  amount: '2',
  filled: status === 'closed' ? '2' : '0',
  remaining: status === 'closed' ? '0' : '2',
  status,
});

const upstream: Upstream = {
  [ME]: trpc({ userId: USER, handle: 'test' }),
  [POSITIONS]: trpc([held, settled]),
  [ACCOUNT]: trpc({ asset: 'USDC', startBalance: '1000', cash: '989', held: '11', buyingPower: '978', paper: true }),
  [POLICY]: trpc(policy),
  '/api/v1/orders/open': rest([order('TEST-o1', 'TEST-C-100', 'open'), order('TEST-o2', 'TEST/USDC', 'open')]),
  '/api/v1/orders/closed': rest([order('TEST-o3', 'TEST-C-100', 'closed')]),
  '/api/v1/markets': rest([
    { id: 'TEST-opt-1', symbol: 'TEST-C-100', base: 'TEST', option: true },
    { id: 'TEST-spot', symbol: 'TEST/USDC', base: 'TEST', option: false },
  ]),
};

describe('options account redesign routes (paper book)', () => {
  it('GET /options/positions', async () => {
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /options/positions', '/options/positions/');
    expect(body['paper']).toBe(true);
    const results = body['results'] as Record<string, unknown>[];
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      option_id: 'TEST-opt-1',
      chain_symbol: 'TEST',
      quantity: '2',
      average_price: '5.5',
      strike_price: '100',
      paper: true,
    });
    const nonzero = await expectStoredShape(app, 'GET /options/positions', '/options/positions/?nonzero=true');
    expect((nonzero['results'] as unknown[]).length).toBe(1);
  });

  it('GET /options/aggregate_positions', async () => {
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /options/aggregate_positions', '/options/aggregate_positions/');
    expect(body['paper']).toBe(true);
    expect(body['results']).toEqual([
      expect.objectContaining({
        chain_symbol: 'TEST',
        strategy: 'long_call',
        quantity: '2',
        legs: [expect.objectContaining({ option_id: 'TEST-opt-1' })],
      }),
    ]);
  });

  it('GET /options/aggregate_positions/strategy', async () => {
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /options/aggregate_positions/strategy', '/options/aggregate_positions/strategy/');
    expect((body['results'] as unknown[]).length).toBe(1);
  });

  it('GET /options/orders', async () => {
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /options/orders', '/options/orders/');
    expect(body['paper']).toBe(true);
    const results = body['results'] as Record<string, unknown>[];
    // The spot order is left out: only orders on option markets are options orders.
    expect(results.map((r) => r['id'])).toEqual(['TEST-o1', 'TEST-o3']);
    expect(results[1]).toMatchObject({
      state: 'closed',
      processed_quantity: '2',
      pending_quantity: '0',
      price: '5.5',
      chain_symbol: 'TEST',
    });
  });

  it('GET /options/option_settings/{x}', async () => {
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /options/option_settings/{x}', '/options/option_settings/TEST-acct/');
    expect(body).toMatchObject({
      account_number: USER,
      trading_on_expiration_enabled: true,
      short_shares_on_option_events_enabled: false,
      paper: true,
    });
  });

  it('GET /accounts/{x}/options_buying_power', async () => {
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /accounts/{x}/options_buying_power', '/accounts/TEST-acct/options_buying_power/');
    expect(body).toMatchObject({
      account_number: USER,
      buying_power: { amount: '978', currency_code: 'USDC' },
      off_intraday_options_buying_power: { amount: '978', currency_code: 'USDC' },
      order_to_replace_id: null,
      paper: true,
    });
  });

  it('passes a refusal through as it came', async () => {
    const unset = {
      error: { json: { message: 'TEST', data: { code: 'PRECONDITION_FAILED', intafacedCode: 'trade.paper_options_balance_unset' } } },
    };
    const app = await redesignApp(OPTIONS_ACCOUNT_ROUTES, {
      ...upstream,
      [ACCOUNT]: refuse(412, unset),
      [POSITIONS]: refuse(401, { code: 'unauthorized' }),
    });
    const bp = await app.inject({ method: 'GET', url: '/api/redesign/accounts/x/options_buying_power' });
    expect(bp.statusCode).toBe(412);
    expect(JSON.parse(bp.body)).toEqual(unset);
    const pos = await app.inject({ method: 'GET', url: '/api/redesign/options/positions' });
    expect(pos.statusCode).toBe(401);
    expect(JSON.parse(pos.body)).toEqual({ code: 'unauthorized' });
  });
});
