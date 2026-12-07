import { describe, expect, it } from 'vitest';
import { expectStoredShape, redesignApp, refuse, rest, trpc, type Upstream } from './harness.test-support.js';
import { bpsAsFraction, ORDER_MARGIN_ROUTES } from './orders-margin.js';

// Every figure below is TEST: upstream answers in svc-trade's, svc-identity's and svc-protocol's own reply shapes.
const USER = '11111111-1111-4111-8111-111111111111';
const WALLET = '0x00000000000000000000000000000000000000aa';
const AS_OF = '2026-12-07T00:00:00.000Z';
const ME = '/api/identity/trpc/me';
const EMBEDDED = '/api/protocol/trpc/embeddedWallet.status';

const me = trpc({ userId: USER, handle: 'test', emailVerified: true });
const markets = rest({
  venueId: 'test',
  asOf: AS_OF,
  value: [
    { symbol: 'TEST-USDC', kind: 'spot', baseAsset: 'TEST', quoteAsset: 'USDC' },
    { symbol: 'TESTP-USDC', kind: 'perpetual', baseAsset: 'TESTP', quoteAsset: 'USDC' },
  ],
});
const status = rest({ enabled: true, available: true, venue: { id: 'test', displayName: 'TEST', proofLevel: 'simulator' } });
const ownerValues = (orderProtectionBps: number | null) =>
  rest({
    compareCap: null,
    chartCountLimit: null,
    drawingCap: null,
    brushPointCap: null,
    delayedBoundarySeconds: null,
    staleAgeSeconds: null,
    renderBudgetMs: null,
    orderProtectionBps,
    queueFillWindowSeconds: null,
    dataClass: null,
  });
const bestPrices = (cap: string | null) =>
  rest({
    venueId: 'test',
    asOf: AS_OF,
    value: { symbol: 'TEST-USDC', bid: '99', ask: '101' },
    slippageCapBps: cap === null ? { known: false } : { known: true, value: cap },
    spreadLimitBps: { known: false },
  });

const order = (id: string, status: string) => ({
  venueOrderId: id,
  venueClientOrderId: `c-${id}`,
  symbol: 'TEST-USDC',
  side: 'buy',
  type: 'limit',
  timeInForce: 'GTC',
  price: '100.5',
  amount: '2',
  filled: '0.5',
  remaining: '1.5',
  averagePrice: null,
  status,
  locked: '150.75',
  lockedAsset: 'USDC',
  reduceOnly: false,
  origin: 'user',
});
const embedded = (address: string | null) =>
  trpc({
    provider: null,
    wallet:
      address === null
        ? null
        : {
            address,
            providerWalletId: 'TEST',
            provider: 'test',
            idempotencyKey: `wallet:embedded:${USER}`,
            createdAt: AS_OF,
            test: true,
            holdsKey: false,
          },
    gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
  });

const modes = rest({
  modes: [
    { mode: 'isolated', offered: true, code: null, reason: null },
    { mode: 'portfolio', offered: false, code: 'trade.portfolio_margin_unset', reason: 'TEST reason' },
  ],
});

describe('order checks, recent orders and margin (intafaced#14376)', () => {
  it('basis points become a fraction on the decimal string', () => {
    expect(bpsAsFraction('50')).toBe('0.005');
    expect(bpsAsFraction('12.5')).toBe('0.00125');
    expect(bpsAsFraction('10000')).toBe('1');
    expect(bpsAsFraction('25000')).toBe('2.5');
  });

  it('GET /orders/order_checks/presubmit_data', async () => {
    const upstream: Upstream = {
      '/api/v1/venue/status': status,
      '/api/v1/charts/owner-values': ownerValues(150),
      '/api/v1/venue/markets': markets,
      '/api/v1/venue/best-prices': bestPrices('50'),
    };
    const app = await redesignApp(ORDER_MARGIN_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /orders/order_checks/presubmit_data', '/orders/order_checks/presubmit_data');
    expect(body.withhold_percentage_for_immediate_share_based_market_buy).toBe('0.005');
    expect(body.threshold_servars).toEqual({ extremely_marketable_limit_order_last_trade_percent: '0.015' });
    expect(body.should_check_limit_price_outside_priceband).toBe(true);
    expect(body.sessions_kill_switch_servars).toEqual({
      all_day_trading_session_kill_switch: false,
      extended_hours_session_kill_switch: false,
    });
    expect(app.asked).not.toContain('POST /api/v1/venue/preview');
    expect(app.asked.every((a) => a.startsWith('GET '))).toBe(true);
  });

  it('presubmit_data keeps blank owner values blank and says a door that is off', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, {
      '/api/v1/venue/status': rest({ enabled: false }),
      '/api/v1/charts/owner-values': ownerValues(null),
    });
    const body = await expectStoredShape(app, 'GET /orders/order_checks/presubmit_data', '/orders/order_checks/presubmit_data');
    expect(body.withhold_percentage_for_immediate_share_based_market_buy).toBeNull();
    expect(body.threshold_servars).toEqual({});
    expect(body.should_check_limit_price_outside_priceband).toBe(false);
    expect(body.short_selling_killswitch_servar).toBe(true);
  });

  it('presubmit_data answers a blank slippage cap as null', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, {
      '/api/v1/venue/status': status,
      '/api/v1/charts/owner-values': ownerValues(null),
      '/api/v1/venue/markets': markets,
      '/api/v1/venue/best-prices': bestPrices(null),
    });
    const body = await expectStoredShape(app, 'GET /orders/order_checks/presubmit_data', '/orders/order_checks/presubmit_data');
    expect(body.withhold_percentage_for_immediate_share_based_market_buy).toBeNull();
  });

  it('GET /orders/calculate_expiration', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [ME]: me });
    const body = await expectStoredShape(app, 'GET /orders/calculate_expiration', '/orders/calculate_expiration');
    expect(body.gtc_expire_datetime).toBeNull();
  });

  it('GET /orderbus/ws/orders/recent', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, {
      [EMBEDDED]: embedded(WALLET),
      '/api/v1/venue/orders/history': (req) => {
        expect(req.query.owner).toBe(WALLET);
        return {
          status: 200,
          body: {
            orders: [
              { order: order('1', 'open'), placedAt: AS_OF },
              { order: order('2', 'filled'), placedAt: AS_OF },
            ],
            next: null,
            asOf: AS_OF,
          },
        };
      },
      '/api/v1/venue/orders/open': rest({ venueId: 'test', asOf: AS_OF, value: [order('1', 'open')] }),
      '/api/v1/venue/markets': markets,
    });
    const body = await expectStoredShape(app, 'GET /orderbus/ws/orders/recent', '/orderbus/ws/orders/recent');
    const results = body.results as Record<string, unknown>[];
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      id: '1',
      assetType: 'spot',
      symbol: 'TEST-USDC',
      quantity: '2',
      filledQuantity: '0.5',
      limitPrice: { amount: '100.5', currency_code: 'USDC' },
      equityOrder: { side: 'buy' },
      cancellable: true,
      derivedState: 'open',
      submittedAt: AS_OF,
    });
    expect(results[1]).toMatchObject({ id: '2', cancellable: false, derivedState: 'filled' });
  });

  it('recent orders: no trading wallet, no orders', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [EMBEDDED]: embedded(null) });
    const body = await expectStoredShape(app, 'GET /orderbus/ws/orders/recent', '/orderbus/ws/orders/recent');
    expect(body.results).toEqual([]);
  });

  it('recent orders: a refusal is answered as it came', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [EMBEDDED]: refuse(401, { code: 'UNAUTHORIZED' }) });
    const res = await app.inject({
      method: 'GET',
      url: '/api/redesign/orderbus/ws/orders/recent',
      headers: { authorization: 'Bearer TEST' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ code: 'UNAUTHORIZED' });
  });

  it('GET /sms/margin/{x}/intraday_buying_power_state', async () => {
    const summary = {
      positions: 1,
      asset: 'USDC',
      available: '900',
      usedMargin: '100',
      totalInitialMargin: '100',
      totalMaintenanceMargin: '50',
      equity: '1000',
      excess: '950',
      deficit: null,
      marginRatio: '0.05',
      buyingPower: '9000',
      missing: [],
    };
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [ME]: me, '/api/v1/futures/margin-summary': rest(summary) });
    const body = await expectStoredShape(
      app,
      'GET /sms/margin/{x}/intraday_buying_power_state',
      '/sms/margin/TEST/intraday_buying_power_state',
    );
    expect(body.accountNumber).toBe(USER);
    expect(body.intradayBuyingPowerState).toEqual(summary);
  });

  it('GET /sms/margin/{x}/buying_power_impact', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [ME]: me });
    const body = await expectStoredShape(app, 'GET /sms/margin/{x}/buying_power_impact', '/sms/margin/TEST/buying_power_impact');
    expect(body).toEqual({});
  });

  it('GET /margin/{x}/eligibility', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [ME]: me, '/api/v1/futures/margin-modes': modes });
    const body = await expectStoredShape(app, 'GET /margin/{x}/eligibility', '/margin/TEST/eligibility');
    expect(body.account_number).toBe(USER);
    expect(body.items).toEqual([
      { passed: true, item_type: 'isolated', error_message: null, margin_upgrade_blocked: null },
      { passed: false, item_type: 'portfolio', error_message: 'TEST reason', margin_upgrade_blocked: 'trade.portfolio_margin_unset' },
    ]);
  });

  it('GET /margin/{x}/upgrade_restrictions', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, { [ME]: me, '/api/v1/futures/margin-modes': modes });
    const body = await expectStoredShape(app, 'GET /margin/{x}/upgrade_restrictions', '/margin/TEST/upgrade_restrictions');
    expect(body.detail).toContain('offered: isolated');
    expect(body.detail).toContain('portfolio (TEST reason)');
  });

  it('a signed-out caller is refused as identity answered', async () => {
    const app = await redesignApp(ORDER_MARGIN_ROUTES, {
      [ME]: refuse(401, { code: 'UNAUTHORIZED' }),
      '/api/v1/futures/margin-modes': modes,
    });
    const res = await app.inject({ method: 'GET', url: '/api/redesign/margin/TEST/upgrade_restrictions' });
    expect(res.statusCode).toBe(401);
  });
});
