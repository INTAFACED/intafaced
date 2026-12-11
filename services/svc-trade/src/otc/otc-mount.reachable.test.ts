import { OtcDeskService } from '../controls/test-admission.js';
import { tradeLedgerOver } from '../ledger-client.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { describe, expect, it } from 'vitest';
import { TRADE_OTC_SETTLE } from '@intafaced/contracts/trade-otc-procedures';
import { type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import {
  formatAmount,
  marketMaker,
  MemoryLedger,
  parseAmount,
  recipes,
  userAvailable,
  type LedgerTx,
  type PostRequest,
} from '@intafaced/ledger-client';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';

import { FixedOtcStake } from './stake-source.js';
import { UNPUBLISHED_OTC_DESK_LAW, type OtcDeskLaw } from './desk-law.js';
import { createConfigOtcMidSource, createObservedOtcMidSource } from './mid-source.js';
import { planOtcSettle, postOtcSettle } from './settle.js';
import { otcSettleIdsFor } from '../spot/ids.js';

const SECRET = 'a-trade-otc-mount-reachability-edge-secret-long';
const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const SESSION = '22222222-2222-4222-8222-222222222222';

const PUBLISHED: OtcDeskLaw = {
  published: true,
  spreadBps: 50,
  minStake: parseAmount('500'),
  counterparty: 'platform',
  quoteTtlMs: 60_000,
  maxMidAgeSeconds: 60,
  minNotional: { USDT: 0n },
  assets: ['BTC'],
  minTier: 'basic',
};

const MID_RAW = 'BTC/USDT:200';

class RecordingLedger extends MemoryLedger {
  readonly posted: PostRequest[] = [];

  override async post(request: PostRequest): Promise<LedgerTx> {
    this.posted.push(request);
    return super.post(request);
  }
}

function principal(userId = USER, scopes: Principal['scopes'] = ['trade:read', 'trade:write']): Principal {
  return {
    sub: userId,
    userId,
    sid: SESSION,
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

const API_KEY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function apiKeyPrincipal(userId = USER): Principal {
  return {
    sub: userId,
    userId,
    sid: API_KEY_ID,
    kid: API_KEY_ID,
    key_env: 'live',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'content-type': 'application/json',
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'SG'),
    'x-intafaced-region': 'SG',
  };
}

interface Desk {
  app: Awaited<ReturnType<typeof buildDesk>>['app'];
  ledger: RecordingLedger;
  setNow: (d: Date) => void;
}

async function buildDesk(
  opts: {
    law?: OtcDeskLaw;
    mids?: ReturnType<typeof createConfigOtcMidSource> | ReturnType<typeof createObservedOtcMidSource>;
    stake?: string;
    mount?: boolean;
  } = {},
) {
  const ledger = tradeLedgerOver(new RecordingLedger());
  let now = new Date('2026-08-10T12:00:00.000Z');

  const otc =
    opts.mount === false
      ? undefined
      : new OtcDeskService(ledger, new FixedOtcStake(parseAmount(opts.stake ?? '1000')), {
          makerDirectory: { published: true, makers: [{ id: 'house', name: 'House desk', route: 'platform' }], selectCap: 1 },
          law: opts.law ?? UNPUBLISHED_OTC_DESK_LAW,
          midSource: opts.mids ?? createObservedOtcMidSource(MID_RAW, () => now),
          now: () => now,
        });

  const appRouter = createTradeRouter({} as TradeService, otc, undefined);
  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

  const app = Fastify();
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof appRouter>['trpcOptions'],
  });
  await app.ready();

  return { app, ledger, setNow: (d: Date) => void (now = d) };
}

async function callMutation(desk: Desk, path: string, input: unknown, p: Principal = principal()) {
  return desk.app.inject({ method: 'POST', url: `/trpc/${path}`, headers: signedHeaders(p), payload: input as object });
}

async function callQuery(desk: Desk, path: string, p: Principal = principal()) {
  return desk.app.inject({ method: 'GET', url: `/trpc/${path}`, headers: signedHeaders(p) });
}

function errorCode(res: { json(): unknown }): string | undefined {
  return (res.json() as { error?: { data?: { code?: string } } }).error?.data?.code;
}

function errorMessage(res: { json(): unknown }): string {
  return (res.json() as { error?: { message?: string } }).error?.message ?? '';
}

function resultData<T>(res: { json(): unknown }): T {
  return (res.json() as { result: { data: T } }).result.data;
}

async function fund(ledger: MemoryLedger, userId: string, assetId: string, value: string) {
  await ledger.post(
    recipes.deposit({ userId, assetId, amount: parseAmount(value), rail: 'test', railRef: `${userId}:${assetId}:${randomUUID()}` }),
  );
}

async function balance(ledger: MemoryLedger, userId: string, assetId: string): Promise<string> {
  return formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
}

describe('the OTC desk is mounted, and what is mounted refuses', () => {
  it('answers deskStatus over HTTP, and says it is refuse-closed rather than 404', async () => {
    const desk = await buildDesk();
    const res = await callQuery(desk, 'otc.deskStatus');

    expect(res.statusCode).toBe(200);
    const status = resultData<{ published: boolean; residual: string | null; statusLine: string }>(res);
    expect(status.published).toBe(false);
    expect(status.residual).toContain('not available yet');
    expect(status.residual).toContain('spread');
    expect(status.statusLine).toContain('published=0');

    await desk.app.close();
  });

  it('refuses to quote at all while the spread is unpublished, and names the ruling', async () => {
    const desk = await buildDesk({ law: UNPUBLISHED_OTC_DESK_LAW });
    const res = await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });

    expect(errorCode(res)).toBe('PRECONDITION_FAILED');
    expect(errorMessage(res)).toMatch(/spread/i);
    expect(res.json()).not.toHaveProperty('result');
    expect(desk.ledger.posted).toHaveLength(0);

    await desk.app.close();
  });

  it('is refuse-closed rather than broken when the composition root mounts no desk', async () => {
    const desk = await buildDesk({ mount: false });

    const status = await callQuery(desk, 'otc.deskStatus');
    expect(resultData<{ published: boolean }>(status).published).toBe(false);

    const quote = await callMutation(desk, 'otc.quote', {
      side: 'buy',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      qty: '1',
      makerIds: ['house'],
    });
    expect(errorCode(quote)).toBe('PRECONDITION_FAILED');

    await desk.app.close();
  });

  it('refuses an unsigned principal — the desk is not open to anonymous callers', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    const res = await desk.app.inject({
      method: 'POST',
      url: '/trpc/otc.quote',
      headers: { 'content-type': 'application/json', 'x-intafaced-region': 'SG' },
      payload: { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] },
    });

    expect(errorCode(res)).toBe('UNAUTHORIZED');
    await desk.app.close();
  });
});

describe('the staked-tier gate stands at the port', () => {
  it('refuses a caller under the published minimum stake, and prices nothing for them', async () => {
    const desk = await buildDesk({ law: PUBLISHED, stake: '100' });
    const res = await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });

    expect(errorCode(res)).toBe('FORBIDDEN');
    expect(errorMessage(res)).toMatch(/stake/i);
    expect(errorMessage(res)).not.toContain('200');
    expect(desk.ledger.posted).toHaveLength(0);

    await desk.app.close();
  });

  it('admits a caller holding exactly the minimum', async () => {
    const desk = await buildDesk({ law: PUBLISHED, stake: '500' });
    const res = await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });

    expect(res.statusCode).toBe(200);
    expect(resultData<{ midPrice: string }>(res).midPrice).toBe('200');

    await desk.app.close();
  });
});

describe('a price that moves money is never supplied by the party it pays', () => {
  it('refuses a body that carries a customer price, under every name it could use', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-mount-price' }));
    await fund(desk.ledger, USER, 'USDT', '10000');

    for (const field of ['midPrice', 'price', 'quotedPrice', 'mid', 'spreadBps', 'limitPrice']) {
      const res = await callMutation(desk, 'otc.quote', {
        side: 'buy',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        qty: '1',
        [field]: field === 'spreadBps' ? 0 : '1',
      });

      expect(errorCode(res), `${field} must be refused`).toBe('BAD_REQUEST');
      expect(errorMessage(res)).toMatch(/unrecognized|unrecognised/i);
    }

    expect(await balance(desk.ledger, USER, 'USDT')).toBe('10000');
    expect(await balance(desk.ledger, USER, 'BTC')).toBe('0');

    await desk.app.close();
  });

  it('prices a clean body off the desk mid at the owner spread', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    const res = await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });

    expect(res.statusCode).toBe(200);
    const quote = resultData<{ midPrice: string; quotedPrice: string; userNotional: string; spreadBps: number }>(res);

    expect(quote.midPrice).toBe('200');
    expect(quote.quotedPrice).toBe('201');
    expect(quote.userNotional).toBe('201');
    expect(quote.spreadBps).toBe(50);

    await desk.app.close();
  });

  it('refuses a pair it can source no mark for, and moves nothing', async () => {
    const desk = await buildDesk({ law: { ...PUBLISHED, assets: ['BTC', 'SOL'] } });
    await fund(desk.ledger, USER, 'USDT', '10000');

    const res = await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'SOL', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });

    expect(errorCode(res)).toBe('PRECONDITION_FAILED');
    expect(errorMessage(res)).toMatch(/SOL\/USDT/);
    expect(await balance(desk.ledger, USER, 'USDT')).toBe('10000');

    await desk.app.close();
  });

  it('refuses every pair when no mid is published anywhere', async () => {
    const desk = await buildDesk({ law: PUBLISHED, mids: createConfigOtcMidSource('') });
    const res = await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });

    expect(errorCode(res)).toBe('PRECONDITION_FAILED');
    expect(errorMessage(res)).toMatch(/refuses rather than quote/);

    await desk.app.close();
  });
});

describe('a quote the desk gave is a quote the desk honours', () => {
  it('fills a buy at the quoted notional and the ledger agrees', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-mount-btc' }));
    await fund(desk.ledger, USER, 'USDT', '10000');

    const quoted = resultData<{ quoteId: string; quotedPrice: string; userNotional: string; expiresAt: string; counterparty: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );

    expect(quoted.counterparty).toBe('platform');
    expect(quoted.expiresAt).toBeTruthy();
    expect(quoted.userNotional).toBe('201');

    const accepted = resultData<{ fillPrice: string; fillNotional: string }>(
      await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId }),
    );
    expect(accepted.fillPrice).toBe(quoted.quotedPrice);
    expect(accepted.fillNotional).toBe('201');

    const settled = await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId });
    expect(settled.statusCode).toBe(200);

    expect(await balance(desk.ledger, USER, 'USDT')).toBe('9799');
    expect(await balance(desk.ledger, USER, 'BTC')).toBe('1');
    expect(formatAmount((await desk.ledger.balance(marketMaker('USDT'))).amount)).toBe('201');
    expect(desk.ledger.reconcile()).toEqual({ ok: true });

    await desk.app.close();
  });

  it('refuses an accept that names a price other than the one quoted, and moves nothing', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-mount-ll' }));
    await fund(desk.ledger, USER, 'USDT', '10000');

    const quoted = resultData<{ quoteId: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );

    const res = await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId, assertedPrice: '1' });
    expect(errorCode(res)).toBe('BAD_REQUEST');
    expect(errorMessage(res)).toMatch(/last look/i);

    expect(await balance(desk.ledger, USER, 'USDT')).toBe('10000');
    expect(await balance(desk.ledger, USER, 'BTC')).toBe('0');

    await desk.app.close();
  });

  it('cannot be filled after it expires, and nothing moves when it is tried', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-mount-exp' }));
    await fund(desk.ledger, USER, 'USDT', '10000');

    const quoted = resultData<{ quoteId: string; expiresAt: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );

    desk.setNow(new Date(Date.parse(quoted.expiresAt) + 1_000));

    const res = await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId });
    expect(errorCode(res)).toBe('BAD_REQUEST');
    expect(errorMessage(res)).toMatch(/expired/i);

    const settle = await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId });
    expect(errorCode(settle)).toBe('NOT_FOUND');

    expect(await balance(desk.ledger, USER, 'USDT')).toBe('10000');
    expect(await balance(desk.ledger, USER, 'BTC')).toBe('0');
    expect(desk.ledger.posted.filter((p) => p.reason?.startsWith('trade.'))).toHaveLength(0);

    await desk.app.close();
  });

  it('refuses an accept from a caller who is not the one quoted', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    const quoted = resultData<{ quoteId: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );

    const res = await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId }, principal(OTHER));
    expect(errorCode(res)).toBe('NOT_FOUND');

    await desk.app.close();
  });
});

describe('a fill is idempotent per business event', () => {
  it('posts three distinct idempotency keys, all derived from the quote id', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-mount-idem' }));
    await fund(desk.ledger, USER, 'USDT', '10000');

    const quoted = resultData<{ quoteId: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );
    await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId });

    const before = desk.ledger.posted.length;
    await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId });
    const settlePosts = desk.ledger.posted.slice(before);

    const keys = settlePosts.map((p) => p.idempotencyKey);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    const ids = otcSettleIdsFor(quoted.quoteId);
    expect(keys.some((k) => k.includes(ids.fillId))).toBe(true);
    expect(keys.some((k) => k.includes(ids.takerOrderId))).toBe(true);
    expect(keys.some((k) => k.includes(ids.makerOrderId))).toBe(true);

    await desk.app.close();
  });

  it('re-posting the same settle plan changes no balance and reuses every transaction', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-mount-replay' }));
    await fund(desk.ledger, USER, 'USDT', '10000');

    const quoted = resultData<{ quoteId: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );
    const accepted = resultData<{ fillNotional: string; fillPrice: string }>(
      await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId }),
    );

    const before = desk.ledger.posted.length;
    const firstSettle = resultData<{ fillId: string; takerOrderId: string; makerOrderId: string }>(
      await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId }),
    );
    const firstKeys = desk.ledger.posted.slice(before).map((p) => p.idempotencyKey);
    const firstTxIds = await Promise.all(firstKeys.map(async (k) => (await desk.ledger.getTxByKey(k))?.id));
    expect(firstTxIds.every((id) => typeof id === 'string')).toBe(true);

    const settledUsdt = await balance(desk.ledger, USER, 'USDT');
    const settledBtc = await balance(desk.ledger, USER, 'BTC');
    expect(settledUsdt).toBe('9799');
    expect(settledBtc).toBe('1');

    const replayHttp = resultData<{ fillId: string; takerOrderId: string; makerOrderId: string }>(
      await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId }),
    );
    expect(replayHttp).toEqual(firstSettle);
    expect(desk.ledger.posted.length).toBe(before + firstKeys.length);

    const ids = otcSettleIdsFor(quoted.quoteId);
    const replay = planOtcSettle({
      law: PUBLISHED,
      bound: {
        quoteId: quoted.quoteId,
        userId: USER,
        side: 'buy',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        qty: parseAmount('1'),
        fillPrice: parseAmount(accepted.fillPrice),
        fillNotional: parseAmount(accepted.fillNotional),
        spreadBps: PUBLISHED.published ? PUBLISHED.spreadBps : 0,
        counterparty: 'platform',
        counterpartyId: 'platform:otc-desk',
        acceptedAt: '2026-08-10T12:00:00.000Z',
      },
      takerOrderId: ids.takerOrderId,
      makerOrderId: ids.makerOrderId,
      fillId: ids.fillId,
    });
    await postOtcSettle(desk.ledger, replay);

    const replayTxIds = await Promise.all(firstKeys.map(async (k) => (await desk.ledger.getTxByKey(k))?.id));
    expect(replayTxIds).toEqual(firstTxIds);
    expect(await balance(desk.ledger, USER, 'USDT')).toBe(settledUsdt);
    expect(await balance(desk.ledger, USER, 'BTC')).toBe(settledBtc);
    expect(formatAmount((await desk.ledger.balance(marketMaker('USDT'))).amount)).toBe('201');
    expect(desk.ledger.reconcile()).toEqual({ ok: true });

    await desk.app.close();
  });
});

describe('otc.settle attribution is the existing trade:write path', () => {
  it('source pin: otc.settle is scopedProcedure trade:write, not serviceProcedure', async () => {
    expect(TRADE_OTC_SETTLE.access).toEqual({ caller: 'scope', scope: 'trade:write', module: 'trade' });
    const desk = await buildDesk({ law: PUBLISHED });
    const passed = await callMutation(desk, 'otc.settle', { quoteId: randomUUID() }, principal(USER, ['trade:write']));
    expect(errorCode(passed)).not.toBe('UNAUTHORIZED');
    expect(errorCode(passed)).not.toBe('FORBIDDEN');
    const refused = await callMutation(desk, 'otc.settle', { quoteId: randomUUID() }, principal(USER, ['trade:read']));
    expect(errorCode(refused)).toBe('FORBIDDEN');
    expect(desk.ledger.posted).toHaveLength(0);
    await desk.app.close();
  });

  it('source pin: orders.create uses the same trade:write guard settle uses', async () => {
    expect(TRADE_OTC_SETTLE.access).toMatchObject({ caller: 'scope', scope: 'trade:write' });
    const desk = await buildDesk({ law: PUBLISHED });
    for (const path of ['orders.create', 'otc.settle']) {
      const readOnly = await callMutation(desk, path, { quoteId: randomUUID() }, principal(USER, ['trade:read']));
      expect(errorCode(readOnly), path).toBe('FORBIDDEN');
      const unsigned = await desk.app.inject({
        method: 'POST',
        url: `/trpc/${path}`,
        headers: { 'content-type': 'application/json', 'x-intafaced-region': 'SG' },
        payload: { quoteId: randomUUID() },
      });
      expect(errorCode(unsigned), path).toBe('UNAUTHORIZED');
      const writer = await callMutation(desk, path, { quoteId: randomUUID() }, principal(USER, ['trade:write']));
      expect(errorCode(writer), path).not.toBe('FORBIDDEN');
      expect(errorCode(writer), path).not.toBe('UNAUTHORIZED');
    }
    expect(desk.ledger.posted).toHaveLength(0);
    await desk.app.close();
  });

  it('refuses an unsigned settle — edge principal HMAC is required', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    const res = await desk.app.inject({
      method: 'POST',
      url: '/trpc/otc.settle',
      headers: { 'content-type': 'application/json', 'x-intafaced-region': 'SG' },
      payload: { quoteId: randomUUID() },
    });
    expect(errorCode(res)).toBe('UNAUTHORIZED');
    expect(desk.ledger.posted).toHaveLength(0);
    await desk.app.close();
  });

  it('refuses settle when the caller holds only trade:read', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    const quoted = resultData<{ quoteId: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }),
    );
    await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId });
    const res = await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId }, principal(USER, ['trade:read']));
    expect(errorCode(res)).toBe('FORBIDDEN');
    expect(desk.ledger.posted.filter((p) => p.reason?.startsWith('trade.'))).toHaveLength(0);
    await desk.app.close();
  });

  it('settles for an API-key principal (kid) the same way a session does', async () => {
    const desk = await buildDesk({ law: PUBLISHED });
    await desk.ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-hmac-kid' }));
    await fund(desk.ledger, USER, 'USDT', '10000');
    const key = apiKeyPrincipal();

    const quoted = resultData<{ quoteId: string }>(
      await callMutation(desk, 'otc.quote', { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] }, key),
    );
    await callMutation(desk, 'otc.accept', { quoteId: quoted.quoteId }, key);
    const settled = await callMutation(desk, 'otc.settle', { quoteId: quoted.quoteId }, key);
    expect(settled.statusCode).toBe(200);
    expect(await balance(desk.ledger, USER, 'USDT')).toBe('9799');
    expect(await balance(desk.ledger, USER, 'BTC')).toBe('1');
    expect(desk.ledger.reconcile()).toEqual({ ok: true });
    await desk.app.close();
  });
});
