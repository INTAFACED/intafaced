import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV, SCREENING_FAIL_CLOSED_ENV, SCREENING_REVIEWED_EMPTY } from '@intafaced/config';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { type MarketLifecyclePort } from '../market-lifecycle.js';
import { READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket } from './testing.js';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from './fee-schedule.js';
import { registerSpotOrderPreviewRest, SPOT_ORDER_PREVIEW_PATH, type SpotOrderPreviewRestDeps } from './order-preview-rest.js';
import { type Market } from './types.js';

// This file proves the blank-list refusal. Since OWNER 258 (1) a dev or test process with no env list screens with
// the owner's unsigned rows (packages/config screening.ts), so the file keeps them out to stay on the blank list.
process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const EDGE_SECRET = 'spot-order-preview-edge-secret-long-enough';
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
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, region),
    'x-intafaced-region': region,
  };
}

const savedRegions = process.env[SANCTIONS_REGIONS_ENV];
const savedSource = process.env[SANCTIONS_SOURCE_ENV];
const savedSwitch = process.env[SCREENING_FAIL_CLOSED_ENV];

beforeEach(() => {
  // vitest.config.ts turns the shared fail-closed switch off for business fixtures. Preview reads that
  // switch (it no longer hard-codes strict), so these screening cases run strict like production.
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

  describe('good-till-date', () => {
    const FUTURE = '2026-08-25T16:00:00.000Z'; // the clock reads 2026-08-24T16:00Z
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
    // Plain words: not the env key or the owner's internal group id.
    expect(response.body).not.toContain('TRADE_FEE_SCHEDULE');
    expect(response.body).not.toContain('unpriced');
    await app.close();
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
    // Floor 100 - 200 bps = 98; the fee is figured at the bid: 100 * 2 = 200 quote, 2 bps ceil = 0.04.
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
