import { TradeService, CopyService } from './controls/test-admission.js';
import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { createTradeRouter } from './router.js';
import { fakeMarket } from './public-rest.js';

import { MemoryCopyFollowStore } from './copy/follow-store.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './copy/fee-share-law.js';
import { createTwap } from './spot/trade-service/algo.js';
import { NO_PAUSES } from './copy/platform-pauses.js';
import type { EngineDepth } from './spot/matching-client.js';
import { partial } from '@intafaced/service-kit/testing';

const EDGE_SECRET = 'trade-promise-falsify-public-doors-edge-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const LEADER = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';

const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-trade' });

const publishedFee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 5_000,
  earningsCapPerFollower: '100',
  decayRoundTrips: 100,
  decayShareBps: 1_000,
};

const publishedJur: CopyJurisdictionLaw = {
  published: true,
  allowedRegions: ['DE'],
};

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: SESSION,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signedHeaders(p: Principal = principal(), region = 'DE'): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, region),
    'x-intafaced-region': region,
  };
}

type WireBody = {
  result?: { data?: unknown };
  error?: {
    message?: string;
    data?: { code?: string; httpStatus?: number; cause?: { code?: string }; blockers?: { code: string }[] };
  };
};

function stubTrade(overrides: Partial<TradeService> = {}): TradeService {
  return {
    convertQuote: async () => {
      throw new Error('convertQuote not stubbed');
    },
    convertExecute: async () => {
      throw new Error('convertExecute not stubbed');
    },
    createTwap: async () => {
      throw new Error('createTwap not stubbed');
    },
    getAlgo: async () => {
      throw new Error('getAlgo not stubbed');
    },
    algoProgress: async () => {
      throw new Error('algoProgress not stubbed');
    },
    pauseAlgo: async () => {
      throw new Error('pauseAlgo not stubbed');
    },
    resumeAlgo: async () => {
      throw new Error('resumeAlgo not stubbed');
    },
    cancelAlgo: async () => {
      throw new Error('cancelAlgo not stubbed');
    },
    ...overrides,
  } as TradeService;
}

async function mountTrpc(opts?: {
  trade?: Partial<TradeService>;
  copy?: CopyService | null;
}): Promise<{ app: ReturnType<typeof Fastify>; trade: TradeService; copy: CopyService | null }> {
  const trade = stubTrade(opts?.trade);
  const copy =
    opts?.copy === null
      ? null
      : (opts?.copy ??
        new CopyService(new MemoryLedger(), {
          feeShareLaw: { published: false },
          jurisdictionLaw: { published: false },
        }));

  const router = createTradeRouter(trade, undefined, copy ?? undefined);
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  await app.ready();
  return { app, trade, copy };
}

async function postTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown>,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({
    method: 'POST',
    url: `/trpc/${path}`,
    headers: { 'content-type': 'application/json', ...headers },
    payload: input,
  });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

async function getTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown> = {},
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const qs = `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.inject({
    method: 'GET',
    url: `/trpc/${path}${qs}`,
    headers,
  });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}


describe('D26-P2-01a refuse-closed defaults (no invent)', () => {
  it('TWAP create refuses blank two-sided mark rather than inventing a feed', async () => {
    const market = fakeMarket({ paper: true });
    const books: ReadonlyArray<Pick<EngineDepth, 'bids' | 'asks'>> = [
      { bids: [['100', '1']], asks: [] },
      { bids: [], asks: [['101', '1']] },
      { bids: [], asks: [] },
    ];
    for (const depth of books) {
      const svc = partial<Parameters<typeof createTwap>[0]>({
        algoEnabled: true,
        spotEnabled: true,
        botVerification: { mode: 'off' },
        replayStoredAlgo: async () => null,
        requireMarket: async () => market,
        platformPauses: async () => NO_PAUSES,
        now: () => new Date('2026-08-24T16:00:00.000Z'),
        matching: partial<Parameters<typeof createTwap>[0]['matching']>({ depth: async () => ({ sequence: 1, ...depth }) }),
      });
      await expect(
        createTwap(svc, principal(), {
          symbol: market.symbol,
          side: 'buy',
          totalQty: parseAmount('1'),
          durationMs: 60_000,
          sliceIntervalMs: 10_000,
          clientAlgoId: `pf-mark-${depth.bids.length}-${depth.asks.length}`,
        }),
      ).rejects.toMatchObject({
        code: 'trade.algo_mark_missing',
        message: expect.stringMatching(/refusing algo rather than inventing a feed/),
      });
    }
  });
});



describe('D26-P2-01a public doors — copy refuse invent §8 rates / jurisdiction', () => {
  it('copy.deskStatus is refuse-closed when §8 laws are blank', async () => {
    const { app } = await mountTrpc();

    const { statusCode, body } = await getTrpc(app, 'copy.deskStatus');
    expect(statusCode).toBe(200);
    const payload = (body.result?.data ?? body.result) as {
      feeSharePublished?: boolean;
      jurisdictionPublished?: boolean;
      residual?: string;
    };
    expect(payload.feeSharePublished).toBe(false);
    expect(payload.jurisdictionPublished).toBe(false);
    expect(payload).not.toHaveProperty('residual');
    expect((payload as { blockers?: { code: string }[] }).blockers?.map((b) => b.code)).toEqual([
      'trade.copy_fee_share_blank',
      'trade.copy_jurisdiction_blank',
      'trade.copy_place_disabled',
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/DIRECTION|D26-|§|leader_share_bps/);
    await app.close();
  });

  it('copy.follow refuses blank jurisdiction — never invents allowlist', async () => {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: { published: false },
    });
    const { app } = await mountTrpc({ copy });

    const { statusCode, body } = await postTrpc(app, 'copy.follow', {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
      clientRequestId: 'test-request-blank-region',
    });

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/served regions/i);
    expect(body.error!.message).not.toMatch(/DIRECTION|D26-|§|leader_share_bps/);
    expect(body.error!.data?.cause?.code).toBe('trade.copy_jurisdiction_blank');
    expect(body.error!.data?.blockers).toEqual([{ code: 'trade.copy_jurisdiction_blank' }, { code: 'trade.copy_place_disabled' }]);
    await app.close();
  });

  it('copy.closeFollowsInClosedRegions detaches follows in every closed region over HTTP', async () => {
    const store = new MemoryCopyFollowStore();
    const open = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
    });
    await open.follow(principal(), {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    const closed = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: { published: true, allowedRegions: [] },
      store,
    });
    const { app } = await mountTrpc({ copy: closed });

    const { statusCode, body } = await postTrpc(app, 'copy.closeFollowsInClosedRegions', {});
    expect(statusCode).toBe(200);
    const payload = (body.result?.data ?? body.result) as {
      scanned?: number;
      closed?: number;
      stillOpen?: number;
      flattenInvented?: boolean;
    };
    expect(payload).toMatchObject({ scanned: 1, closed: 1, stillOpen: 0, flattenInvented: false });
    expect((await closed.listMyFollows(principal(), 50))[0]?.relationshipState).toBe('DETACHED');
    await app.close();
  });

  it('copy.settleFeeShare refuses blank §8 fee rates — never invents leader_share_bps', async () => {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: { published: false },
      jurisdictionLaw: publishedJur,
    });
    const follow = await copy.follow(principal(), {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    const { app } = await mountTrpc({ copy });

    const { statusCode, body } = await postTrpc(app, 'copy.settleFeeShare', {
      followId: follow.followId,
      fillId: 'fill-blank-rate',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    });

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/leader fee share/i);
    await app.close();
  });
});



