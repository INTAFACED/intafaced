import { describe, expect, it } from 'vitest';
import { FUTURES_ROUTES, decimalSub } from './futures.js';
import { expectStoredShape, redesignApp, refuse, rest } from './harness.test-support.js';

// Upstream answers in the owning services' own reply shapes; every value is TEST.
const AS_OF = '2026-12-07T00:00:00.000Z';
const perp = {
  symbol: 'TEST-PERP',
  kind: 'perpetual',
  baseAsset: 'TEST',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.1',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: false },
  funding: { known: false },
  maintenanceMarginRate: { known: true, value: '0.005' },
  status: 'trading',
  listing: { routing: 'show' },
};
const spot = { ...perp, symbol: 'TEST-USDC', kind: 'spot' };
const markets = rest({ venueId: 'test-venue', value: [perp, spot], asOf: AS_OF });
const summary = {
  positions: 1,
  asset: 'USDC',
  available: '100.5',
  usedMargin: '20',
  totalInitialMargin: '20',
  totalMaintenanceMargin: '5',
  equity: '23.25',
  excess: '18.25',
  deficit: '0',
  marginRatio: '0.2',
  buyingPower: '1005',
  missing: [],
};

describe('redesign futures routes', () => {
  it('GET /books/v1/futures_account_eligibility/{x}', async () => {
    const app = await redesignApp(FUTURES_ROUTES, {
      '/api/v1/venue/eligible-instruments': rest({
        venueId: 'test-venue',
        value: { level: 'basic', reason: null, instruments: [{ symbol: 'TEST-PERP', settleAsset: 'USDC', maxLeverageBps: 100000 }] },
        asOf: AS_OF,
      }),
    });
    const body = await expectStoredShape(
      app,
      'GET /books/v1/futures_account_eligibility/{x}',
      '/books/v1/futures_account_eligibility/acc-1',
    );
    expect(body).toMatchObject({ status: 'eligible', level: 'basic', instruments: ['TEST-PERP'] });
  });

  it('GET /books/v1/futures_account_eligibility/{x}: none eligible says so, with the reason', async () => {
    const reason = { code: 'level_unset', message: 'TEST' };
    const app = await redesignApp(FUTURES_ROUTES, {
      '/api/v1/venue/eligible-instruments': rest({ venueId: 'test-venue', value: { level: null, reason, instruments: [] }, asOf: AS_OF }),
    });
    const body = await expectStoredShape(
      app,
      'GET /books/v1/futures_account_eligibility/{x}',
      '/books/v1/futures_account_eligibility/acc-1',
    );
    expect(body).toMatchObject({ status: 'ineligible', reason });
  });

  it('GET /futures/{x}/futures_buying_power', async () => {
    const app = await redesignApp(FUTURES_ROUTES, { '/api/v1/futures/margin-summary': rest(summary) });
    const body = await expectStoredShape(app, 'GET /futures/{x}/futures_buying_power', '/futures/acc-1/futures_buying_power');
    expect(body).toMatchObject({
      buying_power: '1005',
      futures_buying_power: '1005',
      futures_equity: '23.25',
      futures_margin_requirement: '20',
      swaps_buying_power: '1005',
      swaps_trade_balance: '100.5',
      swaps_margin_requirement: '20',
      swaps_market_value: '3.25',
    });
  });

  it('GET /futures/{x}/futures_buying_power: a refusal is answered as it came', async () => {
    const app = await redesignApp(FUTURES_ROUTES, { '/api/v1/futures/margin-summary': refuse(401, { code: 'auth.required' }) });
    const res = await app.inject({ method: 'GET', url: '/api/redesign/futures/acc-1/futures_buying_power' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ code: 'auth.required' });
  });

  it('GET /mktdata/v1/futures/contracts', async () => {
    const app = await redesignApp(FUTURES_ROUTES, { '/api/v1/venue/markets': markets });
    const body = await expectStoredShape(app, 'GET /mktdata/v1/futures/contracts', '/mktdata/v1/futures/contracts');
    expect(body.results).toEqual([
      expect.objectContaining({
        id: 'TEST-PERP',
        multiplier: '1',
        perpetual: true,
        expiration: null,
        tradability: 'tradable',
        state: 'trading',
      }),
    ]);
  });

  it('GET /mktdata/v1/futures/products', async () => {
    const app = await redesignApp(FUTURES_ROUTES, { '/api/v1/venue/markets': markets });
    const body = await expectStoredShape(app, 'GET /mktdata/v1/futures/products', '/mktdata/v1/futures/products');
    expect(body.results).toEqual([
      expect.objectContaining({
        id: 'TEST-PERP',
        exchange: 'test-venue',
        currency: 'USDC',
        underlyingAsset: 'TEST',
        priceIncrements: '0.1',
        activeFuturesContractId: 'TEST-PERP',
        tradingHoursInfo: expect.objectContaining({ alwaysOpen: true }),
      }),
    ]);
  });

  it('GET /mktdata/v1/futures/margin_requirement', async () => {
    const app = await redesignApp(FUTURES_ROUTES, { '/api/v1/venue/markets': markets });
    const body = await expectStoredShape(
      app,
      'GET /mktdata/v1/futures/margin_requirement',
      '/mktdata/v1/futures/margin_requirement?contractId=TEST-PERP',
    );
    expect(body.results).toEqual([
      {
        contractId: 'TEST-PERP',
        symbol: 'TEST-PERP',
        maxLeverageBps: 100000,
        maintenanceMarginRate: '0.005',
        marginTiers: null,
        marginModes: ['isolated'],
      },
    ]);
  });

  it('GET /mktdata/v1/futures/trading_sessions/{x}/{x}', async () => {
    const app = await redesignApp(FUTURES_ROUTES, { '/api/v1/venue/markets': markets });
    const body = await expectStoredShape(
      app,
      'GET /mktdata/v1/futures/trading_sessions/{x}/{x}',
      '/mktdata/v1/futures/trading_sessions/TEST-PERP/2026-12-07',
    );
    expect(body).toEqual({ contractId: 'TEST-PERP', date: '2026-12-07', alwaysOpen: true, tradingHours: null, session: null });
    const unknown = await app.inject({ method: 'GET', url: '/api/redesign/mktdata/v1/futures/trading_sessions/NOPE/2026-12-07' });
    expect(unknown.statusCode).toBe(404);
  });

  it('GET /ws/account/futures', async () => {
    const app = await redesignApp(FUTURES_ROUTES, {
      '/api/v1/futures/margin-summary': rest(summary),
      '/api/v1/outcomes/markets': rest([]),
    });
    const body = await expectStoredShape(app, 'GET /ws/account/futures', '/ws/account/futures');
    expect(body).toEqual({ hasFuturesPosition: true, hasEventContractPosition: false });
  });

  it('subtracts decimal strings exactly', () => {
    expect(decimalSub('23.25', '20')).toBe('3.25');
    expect(decimalSub('1', '1.5')).toBe('-0.5');
    expect(decimalSub('10', '10')).toBe('0');
    expect(decimalSub('0.1', '0.3')).toBe('-0.2');
  });
});
