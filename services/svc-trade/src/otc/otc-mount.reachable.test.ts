import { OtcDeskService } from '../controls/test-admission.js';
import { tradeLedgerOver } from '../ledger-client.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { describe, expect, it } from 'vitest';
import { TRADE_OTC_SETTLE } from '@intafaced/contracts/trade-otc-procedures';
import { type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryLedger, parseAmount, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';

import { FixedOtcStake } from './stake-source.js';
import { UNPUBLISHED_OTC_DESK_LAW, type OtcDeskLaw } from './desk-law.js';
import { createConfigOtcMidSource, createObservedOtcMidSource } from './mid-source.js';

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


function resultData<T>(res: { json(): unknown }): T {
  return (res.json() as { result: { data: T } }).result.data;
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



});



describe('a quote the desk gave is a quote the desk honours', () => {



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



});
