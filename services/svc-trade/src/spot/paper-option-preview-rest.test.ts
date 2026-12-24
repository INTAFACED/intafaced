import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import {
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  SCREENING_REFUSE_FIXTURE,
  SCREENING_REFUSE_UNCONFIGURED,
} from '@intafaced/config';
import { encodeForwardedPrincipal, generateEdgePrincipalKeyPair, signPrincipalHeaderEd25519 } from '@intafaced/contracts/edge';
import { parseAmount } from '@intafaced/ledger-client';
import { partial } from '@intafaced/service-kit/testing';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from './fee-schedule.js';
import { PaperOptionOrders, type PaperOptionOrderPorts } from './paper-option-orders.js';
import { registerPaperOptionPreviewRest } from './paper-option-preview-rest.js';
import { READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket } from './testing.js';

const NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
const EDGE_KEYS = generateEdgePrincipalKeyPair();
const EDGE_TRUST = { edgePublicKey: EDGE_KEYS.publicKey, principalLimits: { maxLifetimeSeconds: 30, clockSkewSeconds: 5 } };
const USER = '11111111-1111-4111-8111-111111111111';
const URL = '/api/v1/orders/preview';
const MARKET = readyMarket('fixture-paper-option', {
  symbol: 'FIX/QUOTE',
  baseAsset: 'fixture-base',
  quoteAsset: 'fixture-quote',
  kind: 'options',
  paper: true,
  lotSize: parseAmount('0.01'),
  minQty: parseAmount('0.01'),
});
const BUY = { symbol: MARKET.symbol, side: 'buy', type: 'limit', amount: '2', price: '100' };
const SCHEDULE = parseFeeScheduleJson(JSON.stringify({ published: true, version: 'preview-test', makerBps: '1', takerBps: '2' }));

const LISTED = { regions: 'AA:programme-ref', source: 'counsel-memo-ref' };
const FIXTURE = { regions: 'AA:placeholder', source: 'test-fixture-not-a-real-list' };

function screening(list: { regions?: string; source?: string }, mode: 'on' | 'off' | undefined = 'on', appEnv = 'test') {
  vi.stubEnv(SANCTIONS_REGIONS_ENV, list.regions);
  vi.stubEnv(SANCTIONS_SOURCE_ENV, list.source);
  vi.stubEnv(SCREENING_FAIL_CLOSED_ENV, mode);
  vi.stubEnv('APP_ENV', appEnv);
}

async function preview(
  payload: Record<string, unknown> = BUY,
  opts: { region?: string; scopes?: string[]; signedIn?: boolean; schedule?: OwnerFeeSchedule; discountBps?: number } = {},
) {
  const { region = 'DE', scopes = ['trade:read'], signedIn = true, schedule = SCHEDULE, discountBps = 0 } = opts;
  const orders = new PaperOptionOrders(
    partial<PaperOptionOrderPorts>({
      ordersEnabled: true,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      now: READY_MARKET_NOW,
      feeSchedule: async () => schedule,
    }),
  );
  const app = Fastify();
  registerPaperOptionPreviewRest(app, {
    edgeTrust: EDGE_TRUST,
    serviceName: 'svc-trade',
    marketBySymbol: async (symbol) => (symbol === MARKET.symbol ? MARKET : null),
    refusals: (market, order) => orders.refusals(market, order),
    feeScheduleNow: async () => schedule,
    feeDiscountBps: async () => discountBps,
  });
  const raw = encodeForwardedPrincipal(
    partial<Principal>({
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes,
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(NOW_MS + 60_000),
    }),
    EDGE_TRUST.principalLimits.maxLifetimeSeconds,
  );
  const headers: Record<string, string> = signedIn
    ? {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeaderEd25519(raw, EDGE_KEYS.privateKey, region),
        'x-intafaced-region': region,
      }
    : {};
  const response = await app.inject({ method: 'POST', url: URL, headers, payload });
  await app.close();
  const body = response.json();
  return { status: response.statusCode, body, codes: ((body.refusals ?? []) as Array<{ code: string }>).map((row) => row.code) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW_MS);
  vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
  screening(LISTED);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('POST /api/v1/orders/preview on a paper option', () => {
  // Catches: a person in a sanctioned region, or anybody while the list isn't set, told that their order can be placed.
  it.each([
    ['the sanctions list is unset', {}, 'DE', SCREENING_REFUSE_UNCONFIGURED],
    ['the sanctions list is blank', { regions: '   ' }, 'DE', SCREENING_REFUSE_UNCONFIGURED],
    ['the region is on the sanctions list', LISTED, 'AA', 'denied.region_blocked'],
    ['the sanctions list is a fixture', FIXTURE, 'DE', SCREENING_REFUSE_FIXTURE],
  ])('is not orderable when %s', async (_name, list, region, code) => {
    screening(list);
    const { status, body, codes } = await preview(BUY, { region });
    expect(status).toBe(200);
    expect(body.orderable).toBe(false);
    expect(codes).toEqual([code]);
    expect(body.refusals[0].field).toBe('region');
  });

  it('is orderable when the order is right and the region is allowed, and nothing is held', async () => {
    const { status, body } = await preview();
    expect(status).toBe(200);
    expect(body).toMatchObject({ orderable: true, refusals: [], holdAmount: '0', feeBps: 2, estimatedFee: '0.0004' });
  });

  // Catches: a hosted server that takes a made-up sanctions list for a real one because a switch says so.
  it('takes a fixture list only where the fail-closed switch is off in dev, never in prod or with the switch unset', async () => {
    screening(FIXTURE, 'off', 'dev');
    expect((await preview()).body).toMatchObject({ orderable: true, refusals: [] });
    screening(FIXTURE, 'off', 'prod');
    expect((await preview()).codes).toEqual([SCREENING_REFUSE_FIXTURE]);
    screening(FIXTURE, undefined, 'dev');
    expect((await preview()).body.orderable).toBe(false);
  });

  it('refuses a caller who is not signed in, one without trade:read, and a value only the server sets', async () => {
    expect(await preview(BUY, { signedIn: false })).toMatchObject({ status: 401, body: { error: 'trade.unauthenticated' } });
    expect(await preview(BUY, { scopes: [] })).toMatchObject({ status: 403, body: { error: 'trade.permission_denied' } });
    expect(await preview({ ...BUY, feeBps: 0 })).toMatchObject({
      status: 400,
      body: { error: 'trade.order_preview_server_values_only' },
    });
  });

  it('names the maker or the taker fee, less the rank discount', async () => {
    const schedule = parseFeeScheduleJson(JSON.stringify({ published: true, version: 'rank-50', makerBps: '80', takerBps: '100' }));
    const taker = await preview(BUY, { schedule, discountBps: 5000 });
    expect(taker.body).toMatchObject({ feeRole: 'taker', feeBps: 50, makerFeeBps: 40, takerFeeBps: 50, feeScheduleVersion: 'rank-50' });
    const maker = await preview({ ...BUY, timeInForce: 'PO' }, { schedule, discountBps: 5000 });
    expect(maker.body).toMatchObject({ feeRole: 'maker', feeBps: 40, orderable: true });
  });

  it('is not orderable, and shows no fee, while the owner has set none for the market (J-cex-spot-10 #3)', async () => {
    const schedule = parseFeeScheduleJson(
      JSON.stringify({
        published: true,
        version: 'rows',
        defaultPairGroup: 'all-others',
        pairGroups: { [MARKET.symbol]: 'unpriced' },
        rows: [{ pairGroup: 'all-others', tierId: 'regular', zeroFee: false, makerBps: '8', takerBps: '10', minFee: null }],
      }),
    );
    const { body, codes } = await preview(BUY, { schedule });
    expect(body).toMatchObject({ estimatedFee: null, feeBps: null, orderable: false });
    expect(codes).toEqual(['trade.fee_schedule_blank']);
  });

  it('refuses the times in force a paper option does not take', async () => {
    for (const timeInForce of ['MOC', 'GTD']) {
      expect((await preview({ ...BUY, timeInForce })).body).toMatchObject({
        orderable: false,
        refusals: [{ code: 'trade.invalid_tif', field: 'timeInForce' }],
      });
    }
  });
});
