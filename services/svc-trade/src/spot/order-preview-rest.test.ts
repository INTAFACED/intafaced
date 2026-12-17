import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import {
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_REFUSE_FIXTURE,
  SCREENING_REFUSE_UNCONFIGURED,
  SCREENING_FAIL_CLOSED_ENV,
  SCREENING_REVIEWED_EMPTY,
} from '@intafaced/config';
import { encodeForwardedPrincipal, generateEdgePrincipalKeyPair, signPrincipalHeaderEd25519 } from '@intafaced/contracts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { type MarketLifecyclePort } from '../market-lifecycle.js';
import { READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket } from './testing.js';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from './fee-schedule.js';
import { registerSpotOrderPreviewRest, SPOT_ORDER_PREVIEW_PATH, type SpotOrderPreviewRestDeps } from './order-preview-rest.js';
import { registerPrivateRest, type PrivateRestDeps } from '../private-rest.js';
import { TradeError, type Market } from './types.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const EDGE_SECRET = 'spot-order-preview-edge-secret-long-enough';
const EDGE_KEYS = generateEdgePrincipalKeyPair();
const EDGE_TRUST = { edgePublicKey: EDGE_KEYS.publicKey, principalLimits: { maxLifetimeSeconds: 30, clockSkewSeconds: 5 } };
const USER = '11111111-1111-4111-8111-111111111111';
const MARKET = readyMarket('fixture-spot', {
  symbol: 'FIX/QUOTE',
  baseAsset: 'fixture-base',
  quoteAsset: 'fixture-quote',
  tickSize: parseAmount('0.01'),
  lotSize: parseAmount('0.01'),
  minQty: parseAmount('0.01'),
  maxQty: parseAmount('1000'),
  minNotional: parseAmount('1'),
  makerBps: 1,
  takerBps: 2,
});

function headers(scopes: string[] = ['trade:read'], region = 'DE'): Record<string, string> {
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
  const raw = encodeForwardedPrincipal(principal, EDGE_TRUST.principalLimits.maxLifetimeSeconds);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeaderEd25519(raw, EDGE_KEYS.privateKey, region),
    'x-intafaced-region': region,
  };
}

async function withScreeningList(regions: string | undefined, source: string | undefined, run: () => Promise<void>): Promise<void> {
  const previousRegions = process.env[SANCTIONS_REGIONS_ENV];
  const previousSource = process.env[SANCTIONS_SOURCE_ENV];
  if (regions === undefined) delete process.env[SANCTIONS_REGIONS_ENV];
  else process.env[SANCTIONS_REGIONS_ENV] = regions;
  if (source === undefined) delete process.env[SANCTIONS_SOURCE_ENV];
  else process.env[SANCTIONS_SOURCE_ENV] = source;
  try {
    await run();
  } finally {
    if (previousRegions === undefined) delete process.env[SANCTIONS_REGIONS_ENV];
    else process.env[SANCTIONS_REGIONS_ENV] = previousRegions;
    if (previousSource === undefined) delete process.env[SANCTIONS_SOURCE_ENV];
    else process.env[SANCTIONS_SOURCE_ENV] = previousSource;
  }
}

const savedRegions = process.env[SANCTIONS_REGIONS_ENV];
const savedSource = process.env[SANCTIONS_SOURCE_ENV];
const savedSwitch = process.env[SCREENING_FAIL_CLOSED_ENV];

beforeEach(() => {
  process.env[SCREENING_FAIL_CLOSED_ENV] = 'on';
  process.env[SANCTIONS_REGIONS_ENV] = SCREENING_REVIEWED_EMPTY;
  process.env[SANCTIONS_SOURCE_ENV] = 'counsel-memo-ref';
});

afterEach(() => {
  if (savedSwitch === undefined) delete process.env[SCREENING_FAIL_CLOSED_ENV];
  else process.env[SCREENING_FAIL_CLOSED_ENV] = savedSwitch;
  if (savedRegions === undefined) delete process.env[SANCTIONS_REGIONS_ENV];
  else process.env[SANCTIONS_REGIONS_ENV] = savedRegions;
  if (savedSource === undefined) delete process.env[SANCTIONS_SOURCE_ENV];
  else process.env[SANCTIONS_SOURCE_ENV] = savedSource;
});

const PUBLISHED_FEE_SCHEDULE = parseFeeScheduleJson(
  JSON.stringify({ published: true, version: 'preview-test', makerBps: '1', takerBps: '2' }),
);

function appWith(input: {
  market?: Market | null;
  lifecycle?: MarketLifecyclePort | null;
  bestAsk?: AmountOrNull | (() => Promise<AmountOrNull>);
  bestBid?: AmountOrNull | (() => Promise<AmountOrNull>);
  submit?: () => Promise<never>;
  ledgerPost?: () => Promise<never>;
  spotEnabled?: boolean;
  feeSchedule?: OwnerFeeSchedule;
  slippageCapBps?: number | null;
  stopMarketCapBps?: SpotOrderPreviewRestDeps['stopMarketCapBps'];
  feeDiscountBps?: (userId: string) => Promise<number>;
  stopLimitEnabled?: boolean;
  matchingHalt?: (marketId: string) => Promise<{ market: boolean; venue: boolean }>;
  operatorRisk?: SpotOrderPreviewRestDeps['operatorRisk'];
  availableBalance?: SpotOrderPreviewRestDeps['availableBalance'];
}) {
  const app = Fastify();
  const bestAsk = input.bestAsk;
  const bestBid = input.bestBid;
  const submit =
    input.submit ??
    vi.fn(async () => {
      throw new Error('matching.submit must not run on preview');
    });
  const ledgerPost =
    input.ledgerPost ??
    vi.fn(async () => {
      throw new Error('ledger.post must not run on preview');
    });
  registerSpotOrderPreviewRest(app, {
    edgeSecret: EDGE_SECRET,
    edgeTrust: EDGE_TRUST,
    serviceName: 'svc-trade',
    now: READY_MARKET_NOW,
    marketBySymbol: async (symbol) => {
      if (input.market === null) return null;
      const market = input.market ?? MARKET;
      return symbol === market.symbol ? market : null;
    },
    marketLifecycle: input.lifecycle === undefined ? READY_MARKET_LIFECYCLE : input.lifecycle,
    stopLimitEnabled: input.stopLimitEnabled,
    bestAsk: async () => {
      if (typeof bestAsk === 'function') return bestAsk();
      return bestAsk === undefined ? parseAmount('100') : bestAsk;
    },
    bestBid: async () => {
      if (typeof bestBid === 'function') return bestBid();
      return bestBid === undefined ? parseAmount('100') : bestBid;
    },
    spotEnabled: input.spotEnabled ?? true,
    futuresEnabled: false,
    optionsSettlementLawStamped: false,
    slippageCapBps: input.slippageCapBps === undefined ? 200 : input.slippageCapBps,
    ...(input.stopMarketCapBps ? { stopMarketCapBps: input.stopMarketCapBps } : {}),
    feeSchedule: input.feeSchedule ?? PUBLISHED_FEE_SCHEDULE,
    ...(input.feeDiscountBps ? { feeDiscountBps: input.feeDiscountBps } : {}),
    ...(input.matchingHalt ? { matchingHalt: input.matchingHalt } : {}),
    ...(input.operatorRisk ? { operatorRisk: input.operatorRisk } : {}),
    ...(input.availableBalance ? { availableBalance: input.availableBalance } : {}),
  });
  return { app, submit, ledgerPost };
}

type AmountOrNull = ReturnType<typeof parseAmount> | null;

const limitBuy = { symbol: MARKET.symbol, side: 'buy', type: 'limit', amount: '2', price: '100' };

describe('POST /api/v1/orders/preview', () => {
  it('previews a paper option, which has no book, without reading one (#12722)', async () => {
    const bestAsk = vi.fn(async () => {
      throw new Error('no book');
    });
    const { app } = appWith({ market: { ...MARKET, kind: 'options', paper: true }, bestAsk });
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ orderable: true, refusals: [], holdAmount: '0' });
    expect(bestAsk).not.toHaveBeenCalled();
  });

  it('returns server-authored decimal strings without moving value', async () => {
    const { app, submit, ledgerPost } = appWith({});
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      symbol: MARKET.symbol,
      side: 'buy',
      type: 'limit',
      amount: '2',
      price: '100',
      timeInForce: 'GTC',
      holdAsset: 'fixture-quote',
      holdAmount: '200',
      protectionPrice: null,
      estimatedFee: '0.0004',
      feeAsset: 'fixture-base',
      feeBps: 2,
      feeRole: 'taker',
      feeScheduleVersion: 'preview-test',
      makerFeeBps: 1,
      takerFeeBps: 2,
      orderable: true,
      refusals: [],
    });
    expect(submit).not.toHaveBeenCalled();
    expect(ledgerPost).not.toHaveBeenCalled();
    await app.close();
  });

  it('quotes maker when a GTC limit buy is strictly below a known best ask', async () => {
    const { app } = appWith({});
    const response = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { ...limitBuy, price: '99' },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ feeRole: 'maker', feeBps: 1, orderable: true });
    await app.close();
  });

  it('quotes taker for a limit sell', async () => {
    const { app } = appWith({});
    const response = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { ...limitBuy, side: 'sell' },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ feeRole: 'taker', side: 'sell' });
    await app.close();
  });

  it('refuses maker-or-cancel and does not call the ledger', async () => {
    const { app, ledgerPost } = appWith({});
    const response = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { ...limitBuy, price: '99', timeInForce: 'MOC' },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().orderable).toBe(false);
    expect(response.json().refusals).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'trade.invalid_tif', field: 'timeInForce' })]),
    );
    expect(ledgerPost).not.toHaveBeenCalled();
    await app.close();
  });

  describe('good-till-date', () => {
    const post = async (payload: Record<string, unknown>) => {
      const { app, ledgerPost } = appWith({});
      const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload });
      await app.close();
      return { response, ledgerPost };
    };
    const refusalsOf = (r: { json: () => { refusals: Array<{ code: string; field: string }> } }) => r.json().refusals;

    it.each([
      ['an expiry in the past', '2026-08-24T15:59:59.000Z', 'trade.invalid_expiry'],
      ['an expiry equal to now', '2026-08-24T16:00:00.000Z', 'trade.invalid_expiry'],
      ['an expiry that is not a date', 'tomorrow', 'trade.invalid_tif'],
    ])('refuses %s', async (_name, expireAt, code) => {
      const { response } = await post({ ...limitBuy, timeInForce: 'GTD', expireAt });
      expect(response.json().orderable).toBe(false);
      expect(refusalsOf(response)).toEqual(expect.arrayContaining([expect.objectContaining({ code, field: 'expireAt' })]));
    });
  });

  it('given a taker fee of 100 bps and a rank discount of 5000, a limit buy preview fee bps is 50', async () => {
    const schedule = parseFeeScheduleJson(JSON.stringify({ published: true, version: 'rank-50', makerBps: '100', takerBps: '100' }));
    const { app, ledgerPost } = appWith({ feeSchedule: schedule, feeDiscountBps: async () => 5000 });
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      feeBps: 50,
      makerFeeBps: 50,
      takerFeeBps: 50,
      feeScheduleVersion: 'rank-50',
      orderable: true,
    });
    expect(ledgerPost).not.toHaveBeenCalled();
    await app.close();
  });

  it('names trade.fee_schedule_blank when the market sits in a pair group with no row (J-cex-spot-10 #3)', async () => {
    const listed = readyMarket(MARKET.id, { ...MARKET, makerBps: 10, takerBps: 20 });
    const feeSchedule = parseFeeScheduleJson(
      JSON.stringify({
        published: true,
        version: 'rows',
        defaultPairGroup: 'all-others',
        pairGroups: { [MARKET.symbol]: 'unpriced' },
        rows: [{ pairGroup: 'all-others', tierId: 'regular', zeroFee: false, makerBps: '8', takerBps: '10', minFee: null }],
      }),
    );
    const { app } = appWith({ market: listed, feeSchedule });
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ estimatedFee: null, feeBps: null, orderable: false });
    const codes = response.json().refusals.map((row: { code: string }) => row.code);
    expect(codes).toContain('trade.fee_schedule_blank');
    expect(codes).not.toContain('trade.order_preview_fee_unavailable');
    expect(response.body).not.toContain('TRADE_FEE_SCHEDULE');
    expect(response.body).not.toContain('unpriced');
    await app.close();
  });

  it('refuses preview when the sanctions list is unset and posts no hold', async () => {
    await withScreeningList(undefined, undefined, async () => {
      const { app, submit, ledgerPost } = appWith({});
      const response = await app.inject({
        method: 'POST',
        url: SPOT_ORDER_PREVIEW_PATH,
        headers: headers(),
        payload: limitBuy,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().orderable).toBe(false);
      expect(response.json().refusals.map((row: { code: string }) => row.code)).toContain(SCREENING_REFUSE_UNCONFIGURED);
      expect(submit).not.toHaveBeenCalled();
      expect(ledgerPost).not.toHaveBeenCalled();
      await app.close();
    });
  });

  it('refuses preview when the sanctions list is blank and posts no hold', async () => {
    await withScreeningList('   ', undefined, async () => {
      const { app, submit, ledgerPost } = appWith({});
      const response = await app.inject({
        method: 'POST',
        url: SPOT_ORDER_PREVIEW_PATH,
        headers: headers(),
        payload: limitBuy,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().orderable).toBe(false);
      expect(response.json().refusals.map((row: { code: string }) => row.code)).toContain(SCREENING_REFUSE_UNCONFIGURED);
      expect(submit).not.toHaveBeenCalled();
      expect(ledgerPost).not.toHaveBeenCalled();
      await app.close();
    });
  });

  it('refuses preview when the region is on the sanctions list and posts no hold', async () => {
    await withScreeningList('AA:programme-ref', 'counsel-memo-ref', async () => {
      const { app, submit, ledgerPost } = appWith({});
      const response = await app.inject({
        method: 'POST',
        url: SPOT_ORDER_PREVIEW_PATH,
        headers: headers(['trade:read'], 'AA'),
        payload: limitBuy,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().orderable).toBe(false);
      expect(response.json().refusals.map((row: { code: string }) => row.code)).toContain('denied.region_blocked');
      expect(submit).not.toHaveBeenCalled();
      expect(ledgerPost).not.toHaveBeenCalled();
      await app.close();
    });
  });

  it('refuses preview when the sanctions list is a fixture and posts no hold', async () => {
    await withScreeningList('AA:placeholder', 'test-fixture-not-a-real-list', async () => {
      const { app, submit, ledgerPost } = appWith({});
      const response = await app.inject({
        method: 'POST',
        url: SPOT_ORDER_PREVIEW_PATH,
        headers: headers(),
        payload: limitBuy,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().orderable).toBe(false);
      expect(response.json().refusals.map((row: { code: string }) => row.code)).toContain(SCREENING_REFUSE_FIXTURE);
      expect(submit).not.toHaveBeenCalled();
      expect(ledgerPost).not.toHaveBeenCalled();
      await app.close();
    });
  });

  it('follows the shared fail-closed switch: a fixture list is orderable only when explicitly off in dev', async () => {
    const savedApp = process.env.APP_ENV;
    const savedSwitch = process.env[SCREENING_FAIL_CLOSED_ENV];
    try {
      await withScreeningList('AA:placeholder', 'test-fixture-not-a-real-list', async () => {
        process.env.APP_ENV = 'dev';
        process.env[SCREENING_FAIL_CLOSED_ENV] = 'off';
        const local = appWith({});
        const open = await local.app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
        expect(open.statusCode, open.body).toBe(200);
        expect(open.json().orderable).toBe(true);
        expect(open.json().refusals).toEqual([]);
        await local.app.close();

        process.env.APP_ENV = 'prod';
        const hosted = appWith({});
        const shut = await hosted.app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
        expect(shut.json().orderable).toBe(false);
        expect(shut.json().refusals.map((row: { code: string }) => row.code)).toContain(SCREENING_REFUSE_FIXTURE);
        await hosted.app.close();

        process.env.APP_ENV = 'dev';
        delete process.env[SCREENING_FAIL_CLOSED_ENV];
        const unset = appWith({});
        const refused = await unset.app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
        expect(refused.json().orderable).toBe(false);
        await unset.app.close();
      });
    } finally {
      if (savedApp === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = savedApp;
      if (savedSwitch === undefined) delete process.env[SCREENING_FAIL_CLOSED_ENV];
      else process.env[SCREENING_FAIL_CLOSED_ENV] = savedSwitch;
    }
  });

  it('stays orderable when shape passes and the sanctions gate allows the region', async () => {
    await withScreeningList('AA:programme-ref', 'counsel-memo-ref', async () => {
      const { app, submit, ledgerPost } = appWith({});
      const response = await app.inject({
        method: 'POST',
        url: SPOT_ORDER_PREVIEW_PATH,
        headers: headers(['trade:read'], 'DE'),
        payload: limitBuy,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().orderable).toBe(true);
      expect(response.json().refusals).toEqual([]);
      expect(submit).not.toHaveBeenCalled();
      expect(ledgerPost).not.toHaveBeenCalled();
      await app.close();
    });
  });

  it('refuses a market sell with trade.protection_unset when the owner floor is unpublished', async () => {
    const { app } = appWith({ slippageCapBps: null, bestBid: parseAmount('100') });
    const response = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { symbol: MARKET.symbol, side: 'sell', type: 'market', amount: '2' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    expect(body.orderable).toBe(false);
    expect(body.protectionPrice).toBeNull();
    expect(body.refusals.map((row: { code: string }) => row.code)).toContain('trade.protection_unset');
    await app.close();
  });

  it('returns the sell floor and estimated fee when the owner cap and a bid exist', async () => {
    const { app } = appWith({ slippageCapBps: 200, bestBid: parseAmount('100') });
    const response = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { symbol: MARKET.symbol, side: 'sell', type: 'market', amount: '2' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    expect(body.orderable).toBe(true);
    expect(body.protectionPrice).toBe('98');
    expect(body.estimatedFee).not.toBeNull();
    expect(body.feeBps).toBe(2);
    expect(body.feeRole).toBe('taker');
    expect(body.refusals).toEqual([]);
    await app.close();
  });

  it('preview and GET /account/fees return the same published maker and taker rates', async () => {
    const schedule = parseFeeScheduleJson(JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10' }));
    const listed = { ...MARKET, makerBps: 10, takerBps: 20 };
    const { app } = appWith({ market: listed, feeSchedule: schedule });
    registerPrivateRest(
      app,
      partial<PrivateRestDeps>({
        edgeSecret: EDGE_SECRET,
        edgeTrust: EDGE_TRUST,
        serviceName: 'svc-trade',
        markets: async () => [listed],
        feeSchedule: schedule,
      }),
    );
    const maker = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { symbol: listed.symbol, side: 'buy', type: 'limit', amount: '1', price: '100', timeInForce: 'PO' },
    });
    const taker = await app.inject({
      method: 'POST',
      url: SPOT_ORDER_PREVIEW_PATH,
      headers: headers(),
      payload: { symbol: listed.symbol, side: 'buy', type: 'limit', amount: '1', price: '100' },
    });
    const fees = await app.inject({ method: 'GET', url: '/api/v1/account/fees', headers: headers() });
    expect(maker.statusCode, maker.body).toBe(200);
    expect(taker.statusCode, taker.body).toBe(200);
    expect(fees.statusCode, fees.body).toBe(200);
    expect(maker.json().feeBps).toBe(8);
    expect(taker.json().feeBps).toBe(10);
    const row = fees.json()[listed.symbol];
    expect(row.makerBps).toBe(8);
    expect(row.takerBps).toBe(10);
    expect(row.maker).toBe('0.0008');
    expect(row.taker).toBe('0.001');
    expect(row.version).toBe('desk');
    await app.close();
  });
});

describe('POST /api/v1/orders/preview: an operator halt in matching (J-cex-spot-02 step 8)', () => {
  const preview = async (matchingHalt: (marketId: string) => Promise<{ market: boolean; venue: boolean }>) => {
    const { app, submit } = appWith({ matchingHalt });
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload: limitBuy });
    await app.close();
    expect(submit).not.toHaveBeenCalled();
    return response;
  };

  it('a halted market is refused before Confirm, with the halt named', async () => {
    const asked: string[] = [];
    const response = await preview(async (marketId) => {
      asked.push(marketId);
      return { market: true, venue: false };
    });
    expect(asked).toEqual([MARKET.id]);
    expect(response.json()).toMatchObject({
      orderable: false,
      refusals: [expect.objectContaining({ code: 'trade.market_halted', field: 'symbol' })],
    });
  });

  it('a venue-wide halt is refused as one', async () => {
    const response = await preview(async () => ({ market: false, venue: true }));
    expect(response.json().refusals.map((r: { code: string }) => r.code)).toEqual(['trade.venue_halted']);
  });

  it('an open book adds nothing, and a failed read adds nothing (place stays the authority)', async () => {
    expect((await preview(async () => ({ market: false, venue: false }))).json()).toMatchObject({ orderable: true, refusals: [] });
    const failed = await preview(async () => {
      throw new Error('matching down');
    });
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toMatchObject({ orderable: true, refusals: [] });
  });
});

describe('POST /api/v1/orders/preview: the operator limits place enforces (J-cex-spot-04 steps 4 and 5)', () => {
  const preview = async (payload: Record<string, unknown>, operatorRisk: SpotOrderPreviewRestDeps['operatorRisk']) => {
    const { app, submit } = appWith({ operatorRisk });
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload });
    await app.close();
    expect(submit).not.toHaveBeenCalled();
    return response.json();
  };

  it('a price outside the band is refused before Confirm, with the edges', async () => {
    const asked: Array<{ side: string; price: string | null; rests: boolean }> = [];
    const body = await preview(limitBuy, async (market, _user, input) => {
      asked.push({ side: input.side, price: input.price === null ? null : formatAmount(input.price), rests: input.rests });
      throw new TradeError('order price is outside the price band 90 to 99', 'trade.price_band', { low: '90', high: '99', collar: '0.05' });
    });
    expect(asked).toEqual([{ side: 'buy', price: '100', rests: true }]);
    expect(body).toMatchObject({
      orderable: false,
      refusals: [{ code: 'trade.price_band', field: 'price', data: { low: '90', high: '99', collar: '0.05' } }],
    });
  });

  it('a full open-order cap is refused with the cap and the count; an IOC is asked as one that cannot rest', async () => {
    const body = await preview(limitBuy, async () => {
      throw new TradeError('2 orders are open', 'trade.operator_throttle', { cap: '2', open: '2' });
    });
    expect(body.refusals).toEqual([
      expect.objectContaining({ code: 'trade.operator_throttle', field: 'symbol', data: { cap: '2', open: '2' } }),
    ]);
    const rests: boolean[] = [];
    await preview({ ...limitBuy, timeInForce: 'IOC' }, async (_market, _user, input) => {
      rests.push(input.rests);
    });
    expect(rests).toEqual([false]);
  });

  it('a limit whose price does not read is not sent to the gate', async () => {
    let asked = false;
    await preview({ ...limitBuy, price: 'abc' }, async () => {
      asked = true;
    });
    expect(asked).toBe(false);
  });
});

describe('POST /api/v1/orders/preview: the market-sell fee and the balance the hold needs (#4679)', () => {
  const preview = async (payload: Record<string, unknown>, over: Parameters<typeof appWith>[0] = {}) => {
    const { app, submit, ledgerPost } = appWith({ slippageCapBps: 200, bestBid: parseAmount('100'), ...over });
    const response = await app.inject({ method: 'POST', url: SPOT_ORDER_PREVIEW_PATH, headers: headers(), payload });
    await app.close();
    expect(submit).not.toHaveBeenCalled();
    expect(ledgerPost).not.toHaveBeenCalled();
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  const sell = { symbol: MARKET.symbol, side: 'sell', type: 'market', amount: '2' };

  it('a market sell names its fee in the quote asset, figured at the best bid (the most its proceeds can be)', async () => {
    const res = await preview(sell);
    expect(res.protectionPrice).toBe('98');
    expect(res).toMatchObject({ feeRole: 'taker', feeBps: 2, estimatedFee: '0.04', feeAsset: 'fixture-quote', orderable: true });
  });

  it('a market sell with no bid refuses trade.no_reference_price and shows no fee', async () => {
    const res = await preview(sell, { bestBid: null });
    expect(res.orderable).toBe(false);
    expect(res.estimatedFee).toBeNull();
    expect(res.refusals.map((r: { code: string }) => r.code)).toContain('trade.no_reference_price');
  });

  it('an order whose hold exceeds the available balance is refused before Confirm, naming both amounts', async () => {
    const asked: string[] = [];
    const res = await preview(limitBuy, {
      availableBalance: async (userId, assetId) => {
        asked.push(`${userId}:${assetId}`);
        return parseAmount('199.99');
      },
    });
    expect(asked).toEqual([`${USER}:fixture-quote`]);
    expect(res.holdAmount).toBe('200');
    expect(res.orderable).toBe(false);
    expect(res.refusals).toContainEqual({
      code: 'ledger.insufficient_funds',
      field: 'holdAmount',
      message: 'this order holds 200 fixture-quote and 199.99 is available',
      data: { holdAmount: '200', available: '199.99', asset: 'fixture-quote' },
    });
  });

  it('an order whose hold fits exactly passes; a sell checks its base asset', async () => {
    const buy = await preview(limitBuy, { availableBalance: async () => parseAmount('200') });
    expect(buy.orderable).toBe(true);
    const asked: string[] = [];
    const sold = await preview(sell, {
      availableBalance: async (_userId, assetId) => {
        asked.push(assetId);
        return parseAmount('1.99');
      },
    });
    expect(asked).toEqual(['fixture-base']);
    expect(sold.orderable).toBe(false);
    expect(sold.refusals.map((r: { code: string }) => r.code)).toContain('ledger.insufficient_funds');
  });

  it('a balance that cannot be read is said, never taken as enough', async () => {
    const res = await preview(limitBuy, {
      availableBalance: async () => {
        throw new Error('ledger down');
      },
    });
    expect(res.orderable).toBe(false);
    expect(res.refusals).toContainEqual({
      code: 'trade.balance_unavailable',
      field: 'holdAmount',
      message: 'your available balance could not be read',
    });
  });
});
